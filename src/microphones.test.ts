// Source: the captain's rule that OpenStream opens the microphone only while
// the hotkey is held, and the OPEN-140 spec: Settings lists microphones
// without opening one.
import { describe, expect, it } from "vitest";
import { listMicrophones } from "./microphones";

const devices = [
  { kind: "audioinput", deviceId: "default", label: "MacBook Air Microphone" },
  { kind: "videoinput", deviceId: "cam", label: "FaceTime HD Camera" },
  { kind: "audioinput", deviceId: "abc", label: "" },
] as MediaDeviceInfo[];

describe("listMicrophones", () => {
  it("lists audio inputs only, numbering one macOS has not named", async () => {
    const stream = { enumerateDevices: async () => devices };
    expect(await listMicrophones(stream)).toEqual([
      { deviceId: "default", label: "MacBook Air Microphone" },
      { deviceId: "abc", label: "Microphone 2" },
    ]);
  });

  it("never opens a stream while listing", async () => {
    let opened = 0;
    const mediaDevices = {
      enumerateDevices: async () => devices,
      getUserMedia: async () => {
        opened += 1;
      },
    };
    await listMicrophones(mediaDevices);
    expect(opened).toBe(0);
  });
});
