export default function Loading() {
  return (
    <div className="max-w-[1360px] mx-auto px-6 md:px-10 pt-32 pb-16 animate-pulse">
      <div className="h-4 w-32 rounded-full bg-forest/10 mb-4" />
      <div className="h-12 w-72 max-w-full rounded-2xl bg-forest/10 mb-10" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-5">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="rounded-[1.5rem] bg-white/70 border border-forest/5 p-3 space-y-3">
            <div className="aspect-[4/3] rounded-xl bg-forest/10" />
            <div className="h-4 w-3/4 rounded-full bg-forest/10" />
            <div className="h-3 w-1/2 rounded-full bg-forest/10" />
          </div>
        ))}
      </div>
    </div>
  );
}
