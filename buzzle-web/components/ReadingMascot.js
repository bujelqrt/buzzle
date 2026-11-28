export default function ReadingMascot() {
  return (
    <svg
      className="mascot"
      viewBox="0 0 24 20"
      width="64"
      height="54"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <g className="mascot__head">
        <rect x="5" y="2" width="14" height="10" fill="#DE886D" />
        <g className="mascot__blink">
          <g className="mascot__eyes" fill="#141414">
            <rect x="8" y="5" width="1.5" height="2.5" />
            <rect x="14.5" y="5" width="1.5" height="2.5" />
          </g>
        </g>
      </g>

      <rect x="4" y="17" width="16" height="1" fill="#9E9689" />
      <rect x="3" y="9" width="9" height="8" fill="#EFECE4" />
      <rect x="12" y="9" width="9" height="8" fill="#E3DDD1" />
      <rect x="11.5" y="9" width="1" height="8" fill="#BDB5A7" />

      <g fill="#7D766B">
        <rect x="5" y="11" width="5" height="1" />
        <rect x="5" y="13" width="4" height="1" />
        <rect x="5" y="15" width="5" height="1" />
        <rect x="14" y="11" width="5" height="1" />
        <rect x="14" y="13" width="4" height="1" />
        <rect x="14" y="15" width="5" height="1" />
      </g>

      <g className="mascot__page">
        <rect x="12" y="9" width="9" height="8" fill="#F7F4EC" />
        <rect x="14" y="11" width="5" height="1" fill="#8C857A" />
        <rect x="14" y="13" width="4" height="1" fill="#8C857A" />
        <rect x="14" y="15" width="5" height="1" fill="#8C857A" />
      </g>

      <rect x="2" y="11" width="2" height="2" fill="#DE886D" />
      <g className="mascot__hand-r">
        <rect x="20" y="11" width="2" height="2" fill="#DE886D" />
      </g>
    </svg>
  );
}

export function HappyMascot() {
  return (
    <svg
      className="hm"
      viewBox="0 0 24 22"
      width="50"
      height="46"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <rect className="hm__shadow" x="6" y="19" width="12" height="1.5" fill="#000" opacity="0.45" />

      <g className="hm__confetti">
        <rect className="hm__dot hm__dot--1" x="4" y="2" width="1.5" height="1.5" fill="var(--accent)" />
        <rect className="hm__dot hm__dot--2" x="11" y="1" width="1.5" height="1.5" fill="#F5B942" />
        <rect className="hm__dot hm__dot--3" x="18" y="2" width="1.5" height="1.5" fill="#DE886D" />
        <rect className="hm__dot hm__dot--4" x="8" y="3" width="1.5" height="1.5" fill="#F2F2F3" />
      </g>

      <g className="hm__body" fill="#DE886D">
        <rect x="6" y="16" width="2" height="2.5" />
        <rect x="9" y="16" width="2" height="2.5" />
        <rect x="13" y="16" width="2" height="2.5" />
        <rect x="16" y="16" width="2" height="2.5" />
        <rect x="5" y="7" width="14" height="9" />
        <g className="hm__arm-l">
          <rect x="3" y="10" width="2" height="2" />
        </g>
        <g className="hm__arm-r">
          <rect x="19" y="10" width="2" height="2" />
        </g>
        <g className="hm__eyes" fill="#141414">
          <rect x="8" y="9.5" width="1.5" height="2.5" />
          <rect x="14.5" y="9.5" width="1.5" height="2.5" />
        </g>
      </g>
    </svg>
  );
}

export function LostMascot() {
  return (
    <svg
      className="lm"
      viewBox="0 0 24 26"
      width="88"
      height="96"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <rect className="lm__shadow" x="7" y="23" width="10" height="1.5" fill="#000" opacity="0.4" />

      <g className="lm__q" fill="var(--accent)">
        <rect x="10.5" y="1" width="3" height="1" />
        <rect x="13" y="2" width="1" height="1.5" />
        <rect x="11.5" y="3" width="2" height="1" />
        <rect x="11.5" y="4" width="1" height="1" />
        <rect x="11.5" y="5.7" width="1" height="1" />
      </g>

      <g className="lm__body" fill="#DE886D">
        <rect x="6" y="18" width="2" height="2.5" />
        <rect x="9" y="18" width="2" height="2.5" />
        <rect x="13" y="18" width="2" height="2.5" />
        <rect x="16" y="18" width="2" height="2.5" />
        <rect x="5" y="9" width="14" height="9" />
        <rect x="3" y="12" width="2" height="2" />
        <rect x="19" y="12" width="2" height="2" />
        <g className="lm__eyes" fill="#141414">
          <rect x="8" y="11.5" width="1.5" height="2.5" />
          <rect x="14.5" y="11.5" width="1.5" height="2.5" />
        </g>
      </g>
    </svg>
  );
}
