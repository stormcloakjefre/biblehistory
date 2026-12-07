/** The app's name, in one place. */
export const APP_NAME = 'Scroll & Quill';
export const APP_TAGLINE = 'Read · Research · Write';

/** The quill mark. Decorative: the name always sits beside it. */
export function QuillMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      className="quill-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M27.6 2.4C20.5 3.4 14.6 7.6 11.4 14.2l3.1-.3-3.8 2.2c-.5 1.6-.9 3.3-1.1 5.1 3.9-.6 7.6-2.4 10.8-5.6l-2.6-.6 4.3-1.9c2.7-3.4 4.6-7 5.5-10.7z"
        fill="currentColor"
      />
      <path
        d="M26.8 3.2 11.6 19.6"
        stroke="var(--quill-shaft, var(--surface))"
        strokeWidth=".7"
        strokeLinecap="round"
      />
      <path d="M11.6 19.6 5 27.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Mark and wordmark, as in the top bar. */
export function Brand() {
  return (
    <span className="brand">
      <QuillMark />
      <span className="brand-name">{APP_NAME}</span>
    </span>
  );
}
