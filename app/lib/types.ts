// Shared DTO types mirrored from the Go backend JSON tags.
// See /Users/toby/Desktop/win369/server/internal/handlers/**/*.go

export type AdminScope = "platform" | "agent_line";
export type ServiceType = "analysis" | "prediction" | "data" | "other";
export type SSOMode = "public" | "query_token" | "signed_url" | "internal_jwt";
export type ServiceAdminAuthScheme = "bearer" | "internal_token";

export type AdminUser = {
  id: string;
  username: string;
  display_name: string;
  scope: AdminScope;
  agent_line_id: string | null;
  enabled?: boolean;
  last_login_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type AdminLoginResponse = {
  token: string;
  admin: AdminUser;
};

export type AgentLine = {
  id: string;
  code: string;
  name: string;
  contact: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type Service = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  service_type: ServiceType;
  sso_mode: SSOMode;
  launch_url: string;
  icon_url: string | null;
  enabled: boolean;
  sort_order: number;
  maintenance: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  // Only populated on admin endpoints (/api/v1/admin/services/*). The
  // user-facing /api/v1/services endpoint returns a trimmed view and never
  // exposes this. Empty string for public / signed_url modes.
  sso_secret: string;
  // Admin-proxy configuration. Only present on admin endpoints. When
  // has_agent_admin is true, agent_admin_base_url is required and the
  // win369 proxy forwards admin-scope requests upstream.
  has_agent_admin: boolean;
  agent_admin_base_url: string | null;
  // Indicator only — the raw token value is never sent to the client.
  // true means "upstream bearer token is configured", false means "no token".
  agent_admin_auth_token_set: boolean;
  // Controls how the Go proxy sends the upstream admin token. "bearer" emits
  // `Authorization: Bearer <token>` (default / bailine); "internal_token" emits
  // `X-Internal-Token: <token>` (sportbot).
  agent_admin_auth_scheme: ServiceAdminAuthScheme;
};

// ServiceAdminGrantView mirrors admin/ServiceAdminGrantView from
// platform_service_grants.go. Returned by
// GET /api/v1/admin/services/{id}/admin-grants.
export type ServiceAdminGrantView = {
  id: string;
  service_id: string;
  agent_line_id: string;
  agent_line_code: string;
  agent_line_name: string;
  agent_enabled: boolean;
  granted_by: string | null;
  granted_at: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type AgentLineService = {
  agent_line_id: string;
  service_id: string;
  enabled: boolean;
  granted_by: string | null;
  granted_at: string;
  notes: string | null;
};

export type User = {
  id: string;
  line_user_id: string;
  display_name: string | null;
  picture_url: string | null;
  agent_line_id: string | null;
  bound_at: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

// PlatformUserView mirrors admin/platformUserView from platform_users.go.
// Returned by /api/v1/admin/platform/users* endpoints.
export type PlatformUserView = {
  id: string;
  line_user_id: string;
  display_name: string;
  picture_url: string;
  agent_line_id: string | null;
  agent_line_code: string;
  agent_line_name: string;
  enabled: boolean;
  bound_at: string | null;
  created_at: string;
  updated_at: string;
};

export type UserServiceAccess = {
  user_id: string;
  service_id: string;
  enabled: boolean;
  granted_by: string | null;
  granted_at: string;
  notes: string | null;
};

export type ServiceAccessLog = {
  id: string;
  user_id: string;
  agent_line_id: string;
  service_id: string;
  sso_mode: SSOMode;
  ip: string | null;
  user_agent: string | null;
  success: boolean;
  error_code: string | null;
  launched_at: string;
};

// AccessLogView is the flattened audit-log row returned by
// /admin/audit/access-logs and /admin/agent/audit/access-logs. It denormalises
// the user / agent_line / service rows to avoid N+1 lookups on the client.
export type AccessLogView = {
  id: string;
  user_id: string;
  agent_line_id: string;
  service_id: string;
  launched_at: string;
  ip: string | null;
  user_agent: string | null;
  success: boolean;
  error_code: string | null;
  error_msg: string | null;
  sso_mode: SSOMode;
  user_display_name: string;
  user_line_user_id: string;
  agent_line_code: string;
  agent_line_name: string;
  service_code: string;
  service_name: string;
};

export type UserView = {
  id: string;
  line_user_id: string;
  display_name: string;
  picture_url: string;
  agent_line_id: string | null;
};

export type LineLoginResponse = {
  token: string;
  user: UserView;
};

export type MeResponse = {
  id: string;
  line_user_id: string;
  display_name: string;
  picture_url: string;
  enabled: boolean;
  agent_line_id: string | null;
  agent_line_code?: string;
  agent_line_name?: string;
  bound_at?: string;
};

// GET /api/v1/services returns a lean view (not the full Service row).
export type ServiceListItem = {
  id: string;
  code: string;
  name: string;
  description: string;
  icon_url: string;
  service_type: ServiceType;
  enabled_for_me: boolean;
  maintenance: boolean;
};

export type LaunchResponse = {
  launch_url: string;
};

export type CursorList<T> = {
  data: T[];
  next_cursor: string | null;
};

// Banner ad row exposed by /api/v1/admin/banners*. starts_at / ends_at are
// optional ISO timestamps — null means "no window bound on that side".
// agent_line_ids is the visibility scope: empty array means "global / everyone
// sees it", non-empty means only LIFF users bound to one of those lines see it.
export type Banner = {
  id: string;
  title: string;
  image_url: string;
  target_url: string;
  target_blank: boolean;
  position: number;
  enabled: boolean;
  starts_at: string | null;
  ends_at: string | null;
  agent_line_ids: string[];
  created_at: string;
  updated_at: string;
};

// AgentAdminServiceSummary is returned by GET /api/agent/me/services — the
// narrow projection of a service the logged-in agent admin can administer via
// the upstream admin-proxy. Secrets (agent_admin_base_url / auth_token) are
// stripped server-side; the frontend only needs enough metadata to render a
// sidebar entry.
export type AgentAdminServiceSummary = {
  id: string;
  code: string;
  name: string;
  icon_url: string;
  sort_order: number;
};

export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};
