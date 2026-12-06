import { lookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";

const MAX_METADATA_READ = 512 * 1024;
const privateIPv4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 3],
]) {
  privateIPv4.addSubnet(address, prefix);
}
const globalIPv6 = new BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");
const specialIPv6 = new BlockList();
for (const [address, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) {
  specialIPv6.addSubnet(address, prefix, "ipv6");
}

function isPublicRadioAddress(address) {
  if (isIP(address) === 4) return !privateIPv4.check(address);
  return isIP(address) === 6 && globalIPv6.check(address, "ipv6") && !specialIPv6.check(address, "ipv6");
}

function lookupPublicRadioHost(hostname, options, callback) {
  lookup(hostname, { all: true, family: options.family }, (error, answers) => {
    if (error) {
      callback(error);
      return;
    }
    const publicAnswers = answers.filter(({ address }) => isPublicRadioAddress(address));
    if (!publicAnswers.length) {
      callback(new Error("Radio metadata requires a public address"));
      return;
    }
    if (options.all) {
      callback(null, publicAnswers);
    } else {
      callback(null, publicAnswers[0].address, publicAnswers[0].family);
    }
  });
}

function requestMetadataStream(url, signal) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      (isIP(host) && !isPublicRadioAddress(host))) {
    throw new Error("Unsupported radio metadata URL");
  }
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const upstream = request(url, {
      signal,
      lookup: lookupPublicRadioHost,
      headers: {
        "icy-metadata": "1",
        "user-agent": "NaviGlassPlayer/0.1",
      },
    }, resolve);
    upstream.on("error", reject);
    upstream.end();
  });
}

export async function readIcyTitle(chunks, interval) {
  let audioRemaining = interval;
  let metadataRemaining = 0;
  let metadata = [];
  let total = 0;

  for await (const chunk of chunks) {
    const bytes = chunk.subarray(0, MAX_METADATA_READ - total);
    total += bytes.length;
    for (let offset = 0; offset < bytes.length;) {
      if (audioRemaining) {
        const count = Math.min(audioRemaining, bytes.length - offset);
        audioRemaining -= count;
        offset += count;
      } else if (metadataRemaining) {
        const count = Math.min(metadataRemaining, bytes.length - offset);
        metadata.push(bytes.subarray(offset, offset + count));
        metadataRemaining -= count;
        offset += count;
        if (!metadataRemaining) {
          const block = Buffer.concat(metadata);
          const text = block.toString("utf8");
          const decoded = text.includes("\uFFFD") ? new TextDecoder("windows-1252").decode(block) : text;
          const title = decoded.match(/(?:^|;)\s*StreamTitle\s*=\s*'(.*?)';/is)?.[1]
            ?.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, 240);
          if (title) return title;
          metadata = [];
          audioRemaining = interval;
        }
      } else {
        metadataRemaining = bytes[offset++] * 16;
        if (!metadataRemaining) audioRemaining = interval;
      }
    }
    if (total >= MAX_METADATA_READ) break;
  }
  return "";
}

export async function probeRadioNowPlaying(streamUrl) {
  const signal = AbortSignal.timeout(6500);
  let url = new URL(streamUrl);
  for (let hop = 0; hop < 5; hop += 1) {
    const response = await requestMetadataStream(url, signal);
    try {
      const { location } = response.headers;
      if (location && [301, 302, 303, 307, 308].includes(response.statusCode)) {
        url = new URL(location, url);
        continue;
      }
      const interval = Number(response.headers["icy-metaint"]);
      const supported = response.statusCode === 200 && Number.isInteger(interval) &&
        interval > 0 && interval < MAX_METADATA_READ;
      return { supported, title: supported ? await readIcyTitle(response, interval) : "" };
    } finally {
      response.destroy();
    }
  }
  return { supported: false, title: "" };
}
