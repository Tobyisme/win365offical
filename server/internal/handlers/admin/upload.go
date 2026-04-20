package admin

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"

	"win369/server/internal/httpx"
)

// Image upload endpoint for service icons (and any future platform-admin assets).
//
// Security posture:
//   - Router enforces platform-admin scope + IP rate limit before we run.
//   - Caller-supplied Content-Type is NOT trusted; MIME is detected from the
//     first 512 bytes of the uploaded buffer.
//   - Only a small whitelist of raster image types is accepted (no SVG — SVGs
//     can carry script).
//   - Filenames are random UUIDs with an extension derived from the detected
//     MIME, so there is no way for a caller to influence the on-disk path.
//   - Written files are served back via a separate read-only endpoint that
//     joins against filepath.Base of the URL segment, so ".." traversal can
//     never escape the uploads dir.

// allowedImageTypes maps detected MIME to the file extension we write on disk.
// Keep the map small — every entry widens the attack surface.
var allowedImageTypes = map[string]string{
	"image/png":  ".png",
	"image/jpeg": ".jpg",
	"image/webp": ".webp",
}

// uploadMaxBytes caps a single upload. Service icons are tiny; 1 MiB matches
// the global MaxBytesHandler so the caller sees a consistent limit.
const uploadMaxBytes = 1 << 20

// uploadFormField is the multipart field name the frontend must use.
const uploadFormField = "file"

// UploadImage POST /api/v1/admin/uploads/image
//
// Expects a multipart/form-data body with a single "file" field. Returns:
//
//	{ "url": "/api/v1/uploads/<random>.<ext>" }
func (h *PlatformHandler) UploadImage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	// Cap body size at the handler level too — the global MaxBytesHandler
	// already does this, but an explicit cap here keeps this endpoint safe
	// if the global ever changes.
	r.Body = http.MaxBytesReader(w, r.Body, uploadMaxBytes)

	if err := r.ParseMultipartForm(uploadMaxBytes); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			httpx.Error(w, r, httpx.ErrBadRequest("file too large (max 1 MiB)"))
			return
		}
		httpx.Error(w, r, httpx.ErrBadRequest("invalid multipart form"))
		return
	}

	file, header, err := r.FormFile(uploadFormField)
	if err != nil {
		httpx.Error(w, r, httpx.ErrBadRequest("missing 'file' field"))
		return
	}
	defer file.Close()

	// Buffer the whole body (<=1 MiB) so we can sniff the MIME before
	// committing to a filename.
	buf, err := io.ReadAll(file)
	if err != nil {
		slog.ErrorContext(ctx, "upload read failed", slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to read upload"))
		return
	}
	if len(buf) == 0 {
		httpx.Error(w, r, httpx.ErrBadRequest("empty file"))
		return
	}

	// MIME sniffing: http.DetectContentType inspects up to the first 512
	// bytes. We ignore header.Header.Get("Content-Type") because it is
	// attacker-controlled.
	mime := http.DetectContentType(buf)
	if i := strings.Index(mime, ";"); i >= 0 {
		mime = strings.TrimSpace(mime[:i])
	}
	ext, ok := allowedImageTypes[mime]
	if !ok {
		slog.WarnContext(ctx, "upload rejected: bad mime",
			slog.String("mime", mime),
			slog.String("orig_name", header.Filename),
		)
		httpx.Error(w, r, httpx.ErrBadRequest("unsupported image type (png/jpeg/webp only)"))
		return
	}

	// Random filename. uuid.NewString() is hyphen-separated hex; no
	// filesystem-sensitive chars, no influence from the caller.
	name := uuid.NewString() + ext
	dir := uploadsDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		slog.ErrorContext(ctx, "uploads dir mkdir failed", slog.String("dir", dir), slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to prepare storage"))
		return
	}

	dst := filepath.Join(dir, name)
	if err := os.WriteFile(dst, buf, 0o644); err != nil {
		slog.ErrorContext(ctx, "upload write failed", slog.String("path", dst), slog.Any("err", err))
		httpx.Error(w, r, httpx.ErrInternal("failed to write upload"))
		return
	}

	slog.InfoContext(ctx, "image uploaded",
		slog.String("name", name),
		slog.String("mime", mime),
		slog.Int("bytes", len(buf)),
	)

	httpx.JSON(w, r, http.StatusOK, map[string]any{
		"url": "/api/v1/uploads/" + name,
	})
}

// ServeUpload returns an http.Handler that serves files from the uploads dir.
// The URL parameter {name} is joined via filepath.Base so path traversal
// cannot escape the directory.
func ServeUpload(w http.ResponseWriter, r *http.Request) {
	// Chi routes with {name} wildcard land here. We look up the LAST path
	// segment explicitly so a callable like /api/v1/uploads/../../etc/passwd
	// becomes "passwd" before it touches the filesystem.
	raw := strings.TrimPrefix(r.URL.Path, "/api/v1/uploads/")
	name := filepath.Base(raw)
	if name == "." || name == "/" || name == "" || strings.ContainsAny(name, `/\`) {
		http.NotFound(w, r)
		return
	}

	ext := strings.ToLower(filepath.Ext(name))
	// Only allow the extensions we create. Anything else is either not ours
	// or an attempt to fish for non-image files dropped in the dir.
	allowedExts := map[string]string{
		".png":  "image/png",
		".jpg":  "image/jpeg",
		".jpeg": "image/jpeg",
		".webp": "image/webp",
	}
	ct, ok := allowedExts[ext]
	if !ok {
		http.NotFound(w, r)
		return
	}

	path := filepath.Join(uploadsDir(), name)
	f, err := os.Open(path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}

	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("Content-Disposition", "inline")
	// The response is served to the public. Be explicit that this is not
	// some HTML document even if a caller somehow manages to sniff around.
	w.Header().Set("X-Content-Type-Options", "nosniff")

	if _, err := io.Copy(w, f); err != nil {
		slog.Warn("upload serve copy failed", slog.String("name", name), slog.Any("err", err))
	}
}

// uploadsDir returns the on-disk directory where uploads are stored. Override
// via UPLOADS_DIR; defaults to /data/uploads inside the container.
func uploadsDir() string {
	if v := strings.TrimSpace(os.Getenv("UPLOADS_DIR")); v != "" {
		return v
	}
	return "/data/uploads"
}
