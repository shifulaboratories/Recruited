/**
 * What a screen shows while the next one loads: grey blocks in the shape of
 * the page that is coming, so a slow query reads as loading rather than
 * frozen. They don't shimmer (nothing in this app loops) and they fade in
 * after a beat, so a page that answers quickly never flashes them.
 *
 * Shown by NavPending (src/components/nav-pending.tsx) on a click, not by
 * loading.tsx: see that file for why. No hooks, so it renders on either side.
 */
export function Bone({ w = "100%", h = 12, className = "" }: { w?: number | string; h?: number; className?: string }) {
  return <span aria-hidden className={`skel block ${className}`} style={{ width: w, height: h }} />;
}

/** The outer frame: a live region that says, once, that the page is loading. */
export function Loading({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="skel-wait space-y-6" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** A page header: eyebrow, title and the line under it. */
export function HeaderBones({ actions = 0 }: { actions?: number }) {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <div className="flex-1 min-w-[240px] space-y-2.5">
        <Bone w={90} h={10} />
        <Bone w="min(340px, 70%)" h={26} />
        <Bone w="min(460px, 90%)" h={12} />
      </div>
      {actions > 0 && (
        <div className="flex gap-2">
          {Array.from({ length: actions }, (_, i) => (
            <Bone key={i} w={96} h={34} className="rounded-[var(--rt-radius-sm)]" />
          ))}
        </div>
      )}
    </div>
  );
}

/** A card holding rows: an avatar, two lines of text and a chip on the right. */
export function RowsBones({ rows = 6 }: { rows?: number }) {
  return (
    <ul className="card divide-y divide-rt-border overflow-hidden">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-4 px-4 py-3.5">
          <Bone w={32} h={32} className="rounded-full shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <Bone w={`${38 + ((i * 17) % 30)}%`} h={12} />
            <Bone w={`${24 + ((i * 11) % 20)}%`} h={10} />
          </div>
          <Bone w={56} h={20} className="hidden md:block rounded-full" />
          <Bone w={28} h={20} className="rounded-full" />
        </li>
      ))}
    </ul>
  );
}

/** A plain card with a title line and a few lines of text. */
export function CardBones({ lines = 3, className = "" }: { lines?: number; className?: string }) {
  return (
    <div className={`card p-5 space-y-3 ${className}`}>
      <Bone w="40%" h={14} />
      {Array.from({ length: lines }, (_, i) => (
        <Bone key={i} w={`${92 - ((i * 13) % 35)}%`} h={11} />
      ))}
    </div>
  );
}

export function JobsSkeleton() {
  return (
    <Loading label="Loading your jobs">
      <HeaderBones actions={1} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card p-4 space-y-2.5">
            <Bone w={70} h={10} />
            <Bone w={48} h={24} />
          </div>
        ))}
      </div>
      <div className="grid md:grid-cols-2 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <CardBones key={i} lines={2} />
        ))}
      </div>
    </Loading>
  );
}

export function JobSkeleton() {
  return (
    <Loading label="Loading this job">
      <HeaderBones actions={2} />
      <div className="space-y-3">
        <Bone w={110} h={16} />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card p-3 space-y-2.5 min-h-[180px]">
              <Bone w="55%" h={11} />
              <Bone h={40} />
              <Bone h={40} />
            </div>
          ))}
        </div>
      </div>
      <div className="grid lg:grid-cols-2 gap-3">
        <CardBones lines={4} />
        <CardBones lines={4} />
      </div>
    </Loading>
  );
}

export function ApplicantsSkeleton() {
  return (
    <Loading label="Loading applicants">
      <HeaderBones />
      <div className="flex gap-2 max-w-md">
        <Bone h={36} className="flex-1" />
        <Bone w={64} h={36} />
      </div>
      <RowsBones rows={8} />
    </Loading>
  );
}

export function ApplicantSkeleton() {
  return (
    <Loading label="Loading this applicant">
      <div className="card p-5 sm:p-6 flex flex-wrap items-center gap-5">
        <Bone w={52} h={52} className="rounded-full" />
        <div className="flex-1 min-w-[200px] space-y-2.5">
          <Bone w="min(260px, 60%)" h={22} />
          <Bone w="min(360px, 80%)" h={12} />
        </div>
        <div className="flex gap-2">
          <Bone w={88} h={34} />
          <Bone w={88} h={34} />
        </div>
      </div>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
        <div className="space-y-3">
          <CardBones lines={4} />
          <CardBones lines={5} />
          <CardBones lines={3} />
        </div>
        <div className="space-y-3">
          <CardBones lines={2} />
          <CardBones lines={3} />
        </div>
      </div>
    </Loading>
  );
}

export function InterviewsSkeleton() {
  return (
    <Loading label="Loading interviews">
      <HeaderBones />
      <RowsBones rows={4} />
    </Loading>
  );
}

export function SettingsSkeleton() {
  return (
    <Loading label="Loading settings">
      <HeaderBones />
      <div className="flex gap-2">
        {[0, 1, 2, 3].map((i) => (
          <Bone key={i} w={84} h={30} />
        ))}
      </div>
      <CardBones lines={4} />
      <CardBones lines={3} />
    </Loading>
  );
}

