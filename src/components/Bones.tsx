/** Pale outlines of what is being loaded: the page does not jump when it comes. */
export default function Bones({ hero = false, rows = 5, columns = false, className = 'mt-5' }: { /** the dark card stands above */ hero?: boolean; rows?: number; /** a board of four columns */ columns?: boolean; className?: string }) {
  const bar = (w: string, h = 'h-3') => <span className={`block rounded-full bg-black/[0.07] ${h}`} style={{ width: w }} />;
  return (
    <div role="status" aria-label="Загружаю…" className={`rt-bones w-full ${className}`}>
      {columns ? <div className="grid h-full min-w-[1040px] grid-cols-4 gap-4">{[3, 2, 4, 2].map((k, i) => <div key={i} className="space-y-3 rounded-[20px] bg-black/[0.035] p-3">{bar('40%')}{Array.from({ length: k }, (_, j) => <div key={j} className="h-[72px] rounded-[14px] bg-white" />)}</div>)}</div>
        : <div className="space-y-7">{hero && <div className="h-[174px] rounded-[24px] bg-black/[0.07]" />}
          <div className="divide-y divide-black/[0.05] rounded-[20px] bg-white">{Array.from({ length: rows }, (_, i) => <div key={i} className="flex h-[64px] items-center justify-between gap-6 px-5"><div className="flex-1 space-y-2">{bar(`${[38, 26, 44, 30, 35][i % 5]}%`)}{bar(`${[22, 30, 18, 26, 20][i % 5]}%`, 'h-2.5')}</div>{bar('72px')}</div>)}</div></div>}
    </div>
  );
}
