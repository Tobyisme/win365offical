export default function Footer() {
  return (
    <footer className="border-t border-[var(--border)] bg-background/80 backdrop-blur-xl mt-12 sm:mt-20">
      <div className="mx-auto max-w-[1600px] px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-full.png"
              alt="Win365"
              className="h-8 w-auto object-contain"
            />
          </div>
          <p className="text-xs text-muted-2">
            版權所有 © {new Date().getFullYear()} Win365
          </p>
        </div>
      </div>
    </footer>
  );
}
