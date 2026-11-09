/**
 * Purpose: The page title block: eyebrow label, serif headline, one-line description.
 * Called by: UploadPage.
 * Data source: Static copy.
 */
export function Hero() {
  return (
    <section className="mx-auto max-w-[720px] text-center">
      <p className="text-[11px] font-medium tracking-[0.22em] text-brand uppercase">AI Receipt Extractor</p>
      <h1 className="mx-auto mt-5 max-w-[12ch] font-serif text-[3.25rem] leading-[1.02] tracking-[-0.02em] text-balance sm:text-7xl md:text-[5.25rem]">
        Every receipt, <em className="italic">organized.</em>
      </h1>
      <p className="mx-auto mt-6 max-w-[44ch] text-base leading-relaxed text-pretty text-muted-foreground sm:text-[17px]">
        Upload a receipt and turn it into clean, structured data: merchant, date, totals, and every line
        item.
      </p>
    </section>
  )
}
