/**
 * The skill row's on/off switcher (beUI starc007 "motion" switch, ported).
 *
 * Source: /Users/xdx/MyDurio/starc007-ui-components/components/motion/switch.tsx
 * (MIT, 2026-12-08 user ruling: use a ready-made switcher from the local UI
 * libraries, not a hand-rolled one). Port notes: the app-specific sound
 * hooks (`useSound` / `toggleOn/OffSound` and their audio engine) were
 * dropped; everything else (spring thumb travel, press-squish, disabled
 * shake, reduced-motion fallback) is kept as upstream.
 */
import { animate, motion, MotionConfig, useReducedMotion } from "motion/react"
import { useEffect, useId, useRef, useState } from "react"
import { cn } from "cn"

// Heavy, deliberate thumb - high mass keeps the travel weighty without wobble.
const THUMB_SPRING = { type: "spring", stiffness: 800, damping: 80, mass: 4 } as const

export interface SkillSwitchProps {
  /** Whether the switch is on. */
  checked: boolean
  /** Called with the new state when the switch is toggled. */
  onCheckedChange: (checked: boolean) => void
  /** Dims the switch and stops it from toggling. */
  disabled?: boolean
  /** Accessible name for the switch. */
  ariaLabel?: string
  /** Classes merged onto the root element. */
  className?: string
}

export function SkillSwitch({
  checked,
  onCheckedChange,
  disabled,
  ariaLabel,
  className,
}: SkillSwitchProps) {
  const id = useId()
  const thumbRef = useRef<HTMLDivElement>(null)
  const reduce = useReducedMotion()
  const [isPressed, setIsPressed] = useState(false)

  // Disabled shake feedback when pressed.
  useEffect(() => {
    if (!thumbRef.current || reduce) return
    if (disabled && isPressed) {
      animate(
        thumbRef.current,
        { x: [0, -2, 2, -1, 0] },
        { delay: 0.2, duration: 0.6 },
      )
    }
  }, [disabled, isPressed, reduce])

  const squish = !disabled && isPressed && !reduce

  return (
    <MotionConfig transition={reduce ? { duration: 0 } : THUMB_SPRING}>
      <span className={cn("inline-flex items-center gap-3", className)}>
        <motion.button
          id={id}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={ariaLabel}
          disabled={disabled}
          onClick={() => {
            if (disabled) return
            onCheckedChange(!checked)
          }}
          onPointerDown={() => { setIsPressed(true) }}
          onPointerUp={() => { setIsPressed(false) }}
          onPointerLeave={() => { setIsPressed(false) }}
          initial={false}
          data-state={checked ? "checked" : "unchecked"}
          className={cn(
            "group peer inline-flex h-7 w-12 shrink-0 cursor-pointer items-center px-1 rounded-full outline-none transition-colors duration-200",
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            "disabled:cursor-not-allowed disabled:opacity-60",
            checked ? "justify-end bg-primary" : "justify-start bg-muted-foreground/60",
          )}
        >
          <motion.div
            ref={thumbRef}
            layout
            animate={{ scale: squish ? 0.9 : 1 }}
            className="pointer-events-none block h-5 w-5 rounded-full bg-background shadow-md"
          >
            {/* Stretch toward the destination while active. */}
            <div
              className={cn(
                "size-5",
                squish && (checked ? "ml-1" : "mr-1"),
              )}
            />
          </motion.div>
        </motion.button>
      </span>
    </MotionConfig>
  )
}
