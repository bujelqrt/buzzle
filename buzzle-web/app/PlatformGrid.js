import { PLATFORMS, PLATFORM_ORDER } from "./platforms";

const FALLBACK_PLATFORMS = PLATFORM_ORDER.map((id) => ({
  id,
  name: PLATFORMS[id]?.name || id,
  enabled: true,
}));

function sortPlatforms(list) {
  const rank = new Map(PLATFORM_ORDER.map((id, index) => [id, index]));
  return list
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const aId = String(a.item?.id || "").toLowerCase();
      const bId = String(b.item?.id || "").toLowerCase();
      const aRank = rank.has(aId) ? rank.get(aId) : PLATFORM_ORDER.length;
      const bRank = rank.has(bId) ? rank.get(bId) : PLATFORM_ORDER.length;
      if (aRank !== bRank) return aRank - bRank;
      return a.index - b.index;
    })
    .map(({ item }) => item);
}

export default function PlatformGrid({ platforms }) {
  const source =
    Array.isArray(platforms) && platforms.length > 0 ? platforms : FALLBACK_PLATFORMS;
  const ordered = sortPlatforms(source);

  return (
    <section className="psection" aria-labelledby="platforms-heading" data-fade="">
      <h2 id="platforms-heading" className="psection__title">
        Platform yang didukung
      </h2>
      <ul className="pgrid">
        {ordered.map((platform) => {
          const id = String(platform?.id || "").toLowerCase();
          const meta = PLATFORMS[id];
          const displayName = meta?.name || platform?.name || id;
          const enabled = platform?.enabled !== false;
          const path = meta?.path || "";

          return (
            <li
              key={platform?.id || displayName}
              className={enabled ? "ptile" : "ptile ptile--off"}
              data-fade=""
            >
              {path ? (
                <>
                  <svg
                    className="picon"
                    viewBox="0 0 24 24"
                    width="26"
                    height="26"
                    fill="currentColor"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path d={path} />
                  </svg>
                  <span className="plabel">{enabled ? displayName : "segera"}</span>
                </>
              ) : (
                <>
                  <span className="pwordmark">{displayName}</span>
                  {!enabled && <span className="plabel">segera</span>}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="pnote">
        Logo dan merek adalah milik masing-masing pemiliknya. Buzzle tidak berafiliasi dengan
        platform di atas.
      </p>
    </section>
  );
}
