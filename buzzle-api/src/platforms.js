export const PLATFORM_INFO = [
  { id: "tiktok", name: "TikTok" },
  { id: "instagram", name: "Instagram" },
  { id: "threads", name: "Threads" },
  { id: "x", name: "X (Twitter)" },
  { id: "facebook", name: "Facebook" },
  { id: "youtube", name: "YouTube" },
  { id: "soundcloud", name: "SoundCloud" },
  { id: "mediafire", name: "MediaFire" },
  { id: "bilibili", name: "Bilibili" },
  { id: "douyin", name: "Douyin" },
  { id: "rednote", name: "RedNote" },
  { id: "snackvideo", name: "SnackVideo" },
];

export const PLATFORMS = {
  tiktok: {
    hosts: ["tiktok.com", "vm.tiktok.com", "vt.tiktok.com"],
    media: [
      "tiktokcdn.com",
      "tiktokcdn-us.com",
      "tiktokv.com",
      "tiktok.com",
      "ibytedtos.com",
      "byteoversea.com",
      "muscdn.com",
      "snssdk.com",
      "ttwstatic.com",
    ],
  },
  instagram: {
    hosts: ["instagram.com", "instagr.am"],
    media: ["cdninstagram.com", "fbcdn.net", "instagram.com"],
  },
  threads: {
    hosts: ["threads.com", "threads.net"],
    media: ["cdninstagram.com", "fbcdn.net", "threads.com", "threads.net"],
  },
  x: {
    hosts: ["x.com", "twitter.com"],
    media: ["twimg.com", "video.twimg.com", "x.com", "twitter.com"],
  },
  facebook: {
    hosts: ["facebook.com", "fb.watch", "fb.com", "fb.me"],
    media: ["fbcdn.net", "facebook.com", "fb.watch", "fb.com"],
  },
  douyin: {
    hosts: ["douyin.com", "iesdouyin.com"],
    media: [
      "douyin.com",
      "douyinvod.com",
      "iesdouyin.com",
      "snssdk.com",
      "bytedance.com",
      "byteimg.com",
      "douyinpic.com",
      "ixigua.com",
      "zjcdn.com",
    ],
  },
  rednote: {
    hosts: ["xiaohongshu.com", "rednote.com", "xhslink.com", "xhslink.cn"],
    media: ["xhscdn.com", "rednotecdn.com", "xiaohongshu.com", "rednote.com"],
  },
  youtube: {
    hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
    media: ["googlevideo.com", "ytimg.com", "youtube.com", "youtu.be"],
  },
  soundcloud: {
    hosts: ["soundcloud.com", "on.soundcloud.com", "snd.sc"],
    media: ["sndcdn.com", "soundcloud.com"],
  },
  mediafire: {
    hosts: ["mediafire.com"],
    media: ["mediafire.com"],
  },
  bilibili: {
    hosts: [
      "bilibili.tv",
      "bstation.tv",
      "bili.im",
      "b23.tv",
      "b23.wtf",
      "b23.tf",
      "b23.icu",
      "b23.app",
      "bili2233.cn",
      "bili2233.ch",
      "b23bb.tv",
      "bstation.app",
    ],
    media: [
      "bilibili.tv",
      "bilivideo.com",
      "bilivideo.cn",
      "akamaized.net",
      "bstarstatic.com",
      "hdslb.com",
      "biliimg.com",
      "biliapi.net",
      "biliintl.com",
    ],
  },
  snackvideo: {
    hosts: ["snackvideo.com", "sck.io", "kwai-video.com", "kw.ai"],
    media: [
      "kwai.net",
      "kwcdn.com",
      "kwimgs.com",
      "yximgs.com",
      "snackvideo.com",
      "kuaishou.com",
    ],
  },
};

const SHORT_LINK_HOSTS = [
  "vm.tiktok.com",
  "vt.tiktok.com",
  "v.douyin.com",
  "xhslink.com",
  "xhslink.cn",
  "fb.watch",
  "fb.me",
  "youtu.be",
  "on.soundcloud.com",
  "snd.sc",
  "sck.io",
  "s.snackvideo.com",
  "kw.ai",
  "bili.im",
  "b23.tv",
  "b23.wtf",
  "b23.tf",
  "b23.icu",
  "b23.app",
  "bili2233.cn",
  "bili2233.ch",
  "b23bb.tv",
  "bstation.app",
];

export function detectPlatform(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  for (const [platform, meta] of Object.entries(PLATFORMS)) {
    if (meta.hosts.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) {
      return platform;
    }
  }
  return null;
}

export function isShortLinkHost(host) {
  const h = String(host || "").toLowerCase();
  return SHORT_LINK_HOSTS.includes(h);
}
