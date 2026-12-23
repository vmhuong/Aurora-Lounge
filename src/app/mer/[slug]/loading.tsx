export default function ProductDetailLoading() {
  return (
    <section className="max-w-[1360px] mx-auto px-6 md:px-10 pt-28 pb-16 animate-pulse">
      <div className="flex items-center justify-between mb-8">
        <div className="h-4 w-56 rounded-sm bg-forest/10" />
        <div className="h-9 w-36 rounded-sm bg-forest/10" />
      </div>
      <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-start">
        <div className="lg:col-span-7 flex flex-col-reverse sm:flex-row gap-3.5 items-start">
          <div className="flex sm:flex-col gap-2.5 shrink-0">
            <div className="w-16 h-16 rounded-sm bg-forest/10" />
            <div className="w-16 h-16 rounded-sm bg-forest/10" />
            <div className="w-16 h-16 rounded-sm bg-forest/10" />
          </div>
          <div className="flex-1 aspect-[4/3] w-full rounded-sm bg-forest/10" />
        </div>
        <div className="lg:col-span-5 space-y-5">
          <div className="h-4 w-32 rounded-sm bg-forest/10" />
          <div className="h-10 w-3/4 rounded-sm bg-forest/10" />
          <div className="h-8 w-40 rounded-sm bg-terra/20" />
          <div className="space-y-2 pt-2">
            <div className="h-4 w-full rounded-sm bg-forest/10" />
            <div className="h-4 w-5/6 rounded-sm bg-forest/10" />
          </div>
          <div className="flex gap-2 pt-4">
            <div className="h-9 w-24 rounded-sm bg-forest/10" />
            <div className="h-9 w-24 rounded-sm bg-forest/10" />
            <div className="h-9 w-24 rounded-sm bg-forest/10" />
          </div>
          <div className="h-12 w-full rounded-sm bg-forest/15 mt-4" />
          <div className="h-12 w-full rounded-sm bg-terra/25" />
        </div>
      </div>
    </section>
  );
}
