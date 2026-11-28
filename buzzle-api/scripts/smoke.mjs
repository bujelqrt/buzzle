const BASE = process.env.API_BASE || "http://127.0.0.1:4000";

const cases = [
  {
    platform: "tiktok",
    url: "https://www.tiktok.com/@tiktok/video/7106594312292453675",
  },
  {
    platform: "instagram",
    url: "https://www.instagram.com/p/DRNypWnkXuR/",
  },
  {
    platform: "x",
    url: "https://x.com/LucAuffret/status/1716085946016252251",
  },
  {
    platform: "facebook",
    url: "https://www.facebook.com/watch/?v=10153231379946729",
  },
  {
    platform: "douyin",
    url: "https://www.douyin.com/video/7474112442390318394",
  },
  {
    platform: "rednote",
    url: "https://www.xiaohongshu.com/explore/69e4616e0000000023026c60",
  },
  {
    platform: "youtube",
    url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
  },
];

async function resolveOne(url) {
  const response = await fetch(`${BASE}/api/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  const body = await response.json().catch(() => ({ ok: false, error: "NON_JSON" }));
  return { status: response.status, body };
}

async function downloadOne(token, attempt = 0) {
  const response = await fetch(`${BASE}/api/download?token=${encodeURIComponent(token)}`);
  if (response.status === 429 && attempt === 0) {
    const reset = Number(response.headers.get("ratelimit-reset")) || 60;
    console.log(`  [rate limit] menunggu ${reset + 1} detik lalu coba lagi`);
    await new Promise((resolve) => setTimeout(resolve, (reset + 1) * 1000));
    return downloadOne(token, 1);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    return { ok: false, status: response.status, error: body?.error || `HTTP_${response.status}` };
  }
  let bytes = 0;
  for await (const chunk of response.body) bytes += chunk.length;
  return {
    ok: true,
    status: response.status,
    bytes,
    contentType: response.headers.get("content-type"),
  };
}

const only = process.argv.slice(2).map((id) => id.toLowerCase());
const selected = only.length ? cases.filter((testCase) => only.includes(testCase.platform)) : cases;
if (selected.length === 0) {
  console.error(`Tidak ada platform yang cocok: ${only.join(", ")}`);
  process.exit(1);
}

const results = [];

for (const testCase of selected) {
  const started = Date.now();
  const line = { platform: testCase.platform };
  try {
    const resolved = await resolveOne(testCase.url);
    if (!resolved.body?.ok) {
      line.resolve = { ok: false, status: resolved.status, error: resolved.body?.error || "UNKNOWN" };
      console.log(`${testCase.platform}: RESOLVE GAGAL (${line.resolve.error})`);
      results.push(line);
      continue;
    }

    const item = resolved.body.items?.[0];
    line.resolve = {
      ok: true,
      title: resolved.body.title,
      author: resolved.body.author,
      items: resolved.body.items?.length || 0,
    };
    console.log(
      `${testCase.platform}: RESOLVE OK (${line.resolve.items} item, "${resolved.body.title}")`
    );

    if (!item?.token) {
      line.download = { ok: false, error: "NO_TOKEN" };
      console.log(`${testCase.platform}: DOWNLOAD GAGAL (NO_TOKEN)`);
    } else {
      const downloaded = await downloadOne(item.token);
      line.download = downloaded;
      if (downloaded.ok) {
        console.log(
          `${testCase.platform}: DOWNLOAD OK (${downloaded.bytes} byte, ${downloaded.contentType})`
        );
      } else {
        console.log(
          `${testCase.platform}: DOWNLOAD GAGAL (${downloaded.error}, HTTP ${downloaded.status})`
        );
      }
    }
  } catch (error) {
    line.error = String(error?.message || error);
    console.log(`${testCase.platform}: ERROR ${line.error}`);
  }
  line.ms = Date.now() - started;
  results.push(line);
}

console.log("\n=== RINGKASAN ===");
for (const result of results) {
  const resolveState = result.resolve?.ok ? "resolve OK" : `resolve GAGAL (${result.resolve?.error || result.error || "?"})`;
  const downloadState = result.download?.ok
    ? `download OK ${result.download.bytes} byte`
    : result.download
      ? `download GAGAL (${result.download.error || result.download.status})`
      : "download tidak dicoba";
  console.log(`${result.platform}: ${resolveState}; ${downloadState}`);
}

const passed = results.filter((r) => r.download?.ok).length;
console.log(`\nLulus penuh: ${passed}/${results.length}`);
