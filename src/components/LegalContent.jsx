// A heading can share a block with the text or list immediately below it.
export default function LegalContent({ text, isLight }) {
  return text.split(/\r?\n\s*\r?\n/).map((block, index) => {
    const trimmed = block.trim()
    if (!trimmed) return null
    const heading = /^#+[ \t]*([^\r\n]+)/.exec(trimmed)
    const body = heading ? trimmed.slice(heading[0].length).trim() : trimmed
    return (
      <section key={index} className="space-y-2 text-[12.5px] leading-relaxed [overflow-wrap:anywhere]">
        {heading && (
          <h2 className={`font-semibold text-base ${isLight ? 'text-slate-900' : 'text-white'}`}>{heading[1]}</h2>
        )}
        {body && (
          <p className={`whitespace-pre-line ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>{body}</p>
        )}
      </section>
    )
  })
}
