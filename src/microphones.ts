export type MicrophoneOption = { deviceId: string; label: string };

// Lists the inputs without opening one: the macOS microphone indicator must
// light only while the push-to-talk key is held. A device whose name macOS
// has not shared yet gets a number.
export async function listMicrophones(mediaDevices: Pick<MediaDevices, "enumerateDevices">): Promise<MicrophoneOption[]> {
  const infos = await mediaDevices.enumerateDevices();
  return infos
    .filter((info) => info.kind === "audioinput")
    .map((info, index) => ({ deviceId: info.deviceId, label: info.label || `Microphone ${index + 1}` }));
}
