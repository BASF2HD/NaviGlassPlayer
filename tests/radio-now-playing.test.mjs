import test from "node:test";
import assert from "node:assert/strict";
import { probeRadioNowPlaying, readIcyTitle } from "../radio-now-playing.mjs";

function block(text) {
  const value = Buffer.from(text, "utf8");
  const units = Math.ceil(value.length / 16);
  const result = Buffer.alloc(units * 16 + 1);
  result[0] = units;
  value.copy(result, 1);
  return result;
}

test("ICY titles survive fragmented blocks and empty intervals", async () => {
  const audio = Buffer.from("12345678");
  const wire = Buffer.concat([
    audio, Buffer.from([0]), audio, block("StreamUrl='';"),
    audio, block("StreamTitle='An Artist - It's a Song';StreamUrl='';"),
  ]);
  const chunks = Array.from(wire, (_, index) => wire.subarray(index, index + 1));
  assert.equal(await readIcyTitle(chunks, audio.length), "An Artist - It's a Song");
});

test("ICY playback leaves the title empty when the station supplies no title", async () => {
  assert.equal(await readIcyTitle([Buffer.from([0, 0, 0, 0, 0])], 4), "");
});

test("radio metadata requests reject non-public destinations", async () => {
  for (const url of ["http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/"]) {
    await assert.rejects(probeRadioNowPlaying(url), /Unsupported radio metadata URL/);
  }
});
