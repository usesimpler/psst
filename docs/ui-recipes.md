# UI recipes

psst is headless: it tells you whether a hint is active, and you render it. These recipes connect `useHint` to common component libraries. They all assume:

```ts
export const { useHint } = createHintHooks(psst)
```

Accessibility for every recipe: the popover announces itself without stealing focus, Escape closes it (which dismisses the hint), and the anchor stays usable.

## Radix UI Popover

`popoverProps()` returns `{ open, onOpenChange }`, which is Radix's controlled API. Closing the popover (Escape, outside click, close button) calls `dismiss()`.

```tsx
import * as Popover from '@radix-ui/react-popover'

function ExportButton() {
  const hint = useHint('bulk-export')
  return (
    <Popover.Root {...hint.popoverProps()}>
      <Popover.Anchor asChild>
        <button {...hint.anchorProps()} onClick={() => { hint.engage(); exportRows() }}>Export</button>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          onOpenAutoFocus={(e) => e.preventDefault()}   // don't steal focus
          role="status"
        >
          Export many rows at once.
          <Popover.Close>Got it</Popover.Close>
          <Popover.Arrow />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
```

Use `Popover.Anchor` rather than `Popover.Trigger` so clicking the button runs the feature instead of toggling the hint.

## Radix UI Tooltip

Tooltips usually open on hover; for a hint, control `open` from psst:

```tsx
import * as Tooltip from '@radix-ui/react-tooltip'

const hint = useHint('saved-views')
<Tooltip.Root {...hint.popoverProps()}>
  <Tooltip.Trigger asChild><button {...hint.anchorProps()}>Views</button></Tooltip.Trigger>
  <Tooltip.Content>Save filters as a view</Tooltip.Content>
</Tooltip.Root>
```

## shadcn/ui

shadcn's `Popover` wraps Radix, so the props are the same:

```tsx
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'

export function FeatureHint({ id, children, content }: { id: HintId; children: React.ReactElement; content: React.ReactNode }) {
  const hint = useHint(id)
  return (
    <Popover {...hint.popoverProps()}>
      <PopoverAnchor asChild {...hint.anchorProps()}>{children}</PopoverAnchor>
      <PopoverContent onOpenAutoFocus={(e) => e.preventDefault()} className="w-64 text-sm">
        {content}
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => hint.snooze(86_400_000)}>Later</Button>
          <Button size="sm" onClick={hint.dismiss}>Got it</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
```

Copy this into `components/feature-hint.tsx` and restyle it as you like; the app owns the component.

## Floating UI

```tsx
import { useFloating, offset, flip, shift, useDismiss, useInteractions, FloatingPortal } from '@floating-ui/react'

function HintBubble() {
  const hint = useHint('bulk-export')
  const { open, onOpenChange } = hint.popoverProps()
  const { refs, floatingStyles, context } = useFloating({ open, onOpenChange, middleware: [offset(8), flip(), shift()] })
  const { getFloatingProps } = useInteractions([useDismiss(context)])   // Escape and outside click dismiss
  const anchor = hint.anchorProps()

  return (
    <>
      <button
        data-hint={anchor['data-hint']}
        ref={(el) => { refs.setReference(el); anchor.ref(el) }}
      >
        Export
      </button>
      {open && (
        <FloatingPortal>
          <div ref={refs.setFloating} style={floatingStyles} role="status" {...getFloatingProps()}>
            Export many rows at once. <button onClick={hint.dismiss}>Got it</button>
          </div>
        </FloatingPortal>
      )}
    </>
  )
}
```

## Headless UI

Headless UI's `Popover` is uncontrolled, so render the panel yourself when the hint is active:

```tsx
import { Popover, PopoverPanel } from '@headlessui/react'

const hint = useHint('bulk-export')
<Popover className="relative">
  <button {...hint.anchorProps()} onClick={hint.engage}>Export</button>
  {hint.isActive && (
    <PopoverPanel static className="absolute mt-2" onKeyDown={(e) => e.key === 'Escape' && hint.dismiss()}>
      Export many rows at once. <button onClick={hint.dismiss}>Got it</button>
    </PopoverPanel>
  )}
</Popover>
```

## Mantine

```tsx
import { Popover, Button } from '@mantine/core'

const hint = useHint('bulk-export')
const { open, onOpenChange } = hint.popoverProps()
<Popover opened={open} onChange={onOpenChange} onDismiss={hint.dismiss} withArrow trapFocus={false}>
  <Popover.Target><Button {...hint.anchorProps()} onClick={hint.engage}>Export</Button></Popover.Target>
  <Popover.Dropdown>Export many rows at once.</Popover.Dropdown>
</Popover>
```

## Passive badge or dot

Badges don't ask for a response, so let them retire on their own and only count them as seen once visible:

```ts
'new-reports': { owner: 'analytics', retireAfterMs: 14 * 86_400_000 }
```

```tsx
function ReportsNavItem() {
  const hint = useHint('new-reports', { autoSeen: 'visible' })   // marked seen when ≥50% on screen
  return (
    <a href="/reports" {...hint.anchorProps()} onClick={hint.engage}>
      Reports {hint.isActive && <span className="dot" aria-label="New" />}
    </a>
  )
}
```

## Without React

```ts
import { bindAnchor } from '@usesimpler/psst'

const cleanup = bindAnchor(psst, button, 'bulk-export', {
  onChange: (state) => { tip.hidden = !state.isActive },
})
closeButton.onclick = () => psst.dismiss('bulk-export')
```
