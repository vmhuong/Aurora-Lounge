export default function Loading() {
  return (
    <div className="max-w-[1360px] mx-auto px-6 md:px-10 pt-32 pb-16 space-y-8">
      <div className="flex flex-col items-center justify-center py-6 gap-3">
        <div className="w-10 h-10 rounded-full border-2 border-forest/15 border-t-terra animate-spin" />
        <p className="text-xs font-medium text-forest/60 tracking-wide">
          Đang chuẩn bị không gian Aurora...
        </p>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-5 animate-pulse">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-[1.5rem] bg-white/75 border border-forest/5 p-3 space-y-3"
          >
            <div className="aspect-[4/3] rounded-xl bg-forest/10" />
            <div className="h-4 w-3/4 rounded-full bg-forest/10" />
            <div className="h-3 w-1/2 rounded-full bg-forest/10" />
          </div>
        ))}
      </div>
    </div>
  );
}
