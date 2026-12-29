export function BrandLogo() {
  return (
    <>
      <span
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white shrink-0 ring-1 ring-white/25 shadow-[0_6px_18px_-4px_rgba(255,0,0,0.6)] transition-all duration-200 group-hover:scale-105 group-hover:shadow-[0_8px_22px_-3px_rgba(255,0,0,0.75)]"
        aria-hidden="true"
      >
        <svg viewBox="0 0 32 32" fill="none" className="w-5 h-5">
          {/* Dynamic orbital route arc */}
          <path
            d="M7.5 22.5C9.5 16.5 14.5 10.5 23.5 8.5"
            stroke="white"
            strokeOpacity="0.45"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeDasharray="2 3"
          />
          {/* Sleek angled paper-jet / compass vector */}
          <path
            d="M25.5 6.8L6.2 14.1L14.1 17.9L17.9 25.8L25.5 6.8Z"
            fill="white"
          />
          {/* Crisp inner fold facet */}
          <path
            d="M25.5 6.8L14.1 17.9L17.9 25.8L25.5 6.8Z"
            fill="#FFE4E4"
            fillOpacity="0.55"
          />
          {/* Origin pulse dot */}
          <circle cx="7.5" cy="24.2" r="2" fill="white" fillOpacity="0.9" />
        </svg>
      </span>

      <span className="flex flex-col leading-none">
        <span className="inline-flex items-baseline gap-0 font-display text-[1.22rem] font-extrabold tracking-[-0.035em] text-neutral-950 dark:text-white">
          <span>Yatra</span>
          <span className="bg-gradient-to-r from-[#FF2E2E] via-[#FF0000] to-[#C40000] bg-clip-text text-transparent">
            Saathi
          </span>
          <span className="ml-1.5 font-mono text-[9.5px] font-semibold tracking-[0.22em] uppercase text-[#DC0000] dark:text-[#FF5555]">
            AI
          </span>
        </span>
        <span className="mt-0.5 text-[9px] font-medium tracking-[0.26em] uppercase text-neutral-500 dark:text-neutral-400">
          Smart Travel
        </span>
      </span>
    </>
  );
}
