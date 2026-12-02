/**
 * Motion tokens. Like the colour and type tokens, nothing animates on a number written
 * at the call site - duration, distance and stagger all come from here.
 *
 * The rule this file encodes: motion in VitaliQ explains a change, it does not decorate.
 * A block rises as it arrives so the eye knows where the screen starts and in what order
 * to read it; a row presses in so a tap feels answered; a bar grows so you can see it is
 * a measurement being drawn rather than an image. Nothing loops, nothing bounces, and
 * nothing moves that the person did not cause.
 *
 * One deliberate exception: the mascot's Breathe (components/ui/mascot.tsx), a 1.5% scale over
 * several seconds that stops entirely when the OS reduced-motion setting is on.
 *
 * Every duration here is short on purpose. Anything above about 300ms on a screen this
 * dense reads as the app being slow rather than as the app being smooth.
 */

export const duration = {
  /** Press feedback, toggles, colour changes. Must feel instant. */
  fast: 120,
  /** The default: a block arriving, a row re-ordering, a sheet's content settling. */
  base: 220,
  /** A whole screen's first paint, or a bar drawing itself to its value. */
  slow: 320,
  /** Screen-to-screen push and pop. */
  screen: 280,
} as const;

/**
 * How far a block travels as it arrives. Small - the movement is a hint about order,
 * not a journey. Anything past ~16pt starts to read as a slide.
 */
export const travel = {
  /** A row or a chip inside an already-visible block. */
  sm: 6,
  /** A whole section arriving on first paint. */
  md: 12,
} as const;

/**
 * Delay added per item in a staggered group, in ms, and the cap on how many items are
 * staggered. Past the cap everything shares the last delay: a list of thirty rows must
 * not take three seconds to finish arriving, and anything below the fold has no reason
 * to be animating at all.
 */
export const stagger = {
  step: 45,
  max: 6,
} as const;

/** The delay for item `index` in a staggered group, capped by `stagger.max`. */
export function staggerDelay(index: number): number {
  return Math.min(index, stagger.max) * stagger.step;
}
