// @ts-nocheck
export function Toolbar({ name }) {
  const a = useHint('bulk-export')
  const b = useHint('needs-old')
  const c = useHint(`dyn-${name}`)
  engine.register('forever')
  form.register('email')
  return (
    <div>
      <span data-hint="badge" />
      <span data-hint="typo-hint" />
      <span data-hint={'old-thing'} />
    </div>
  )
}
