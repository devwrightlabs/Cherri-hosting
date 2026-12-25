/**
 * Keyboard-accessible skip link. Visually hidden until it receives keyboard
 * focus (:focus-visible), then shown as a high-contrast teal pill above the
 * sticky header. Targets <main id="main" tabIndex={-1}>.
 */
export default function SkipLink() {
  return (
    <a href="#main" className="skip-link">
      Skip to content
    </a>
  );
}
