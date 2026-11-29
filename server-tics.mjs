// SRB2's server tick header follows the eight-byte UDP packet header.
export const serverTicsPacket = 8;
export const sharedTicsPacket = 255;
const headerSize = 14;
const sharedHeaderSize = headerSize + 2;
const bytesPerCommand = 9;
const maxSlots = 32;

function readTics(bytes) {
  if (!bytes || bytes.length < headerSize) return null;
  const count = bytes[12];
  const slots = bytes[13];
  if (!count || !slots || slots > maxSlots) return null;
  const start = (bytes[8] | bytes[9] << 8 | bytes[10] << 16 | bytes[11] << 24) >>> 0;
  const stride = slots * bytesPerCommand;
  return { count, start, stride, end: headerSize + count * stride };
}

// TCP preserves message order. A peer that opted in can copy overlapping
// commands from the last server tick packet it received on this WebSocket.
export function shareServerTics(packet, previous) {
  const current = readTics(packet);
  const prior = readTics(previous);
  if (!current || !prior || current.end > packet.length || prior.end > previous.length ||
      current.stride !== prior.stride) return packet;

  const distance = (current.start - prior.start) | 0;
  const useFrom = Math.max(distance, 0);
  const shareFrom = Math.max(-distance, 0);
  const count = Math.min(prior.count - useFrom, current.count - shareFrom);
  if (count <= 0) return packet;

  const from = headerSize + useFrom * current.stride;
  const offset = headerSize + shareFrom * current.stride;
  const length = count * current.stride;
  if (packet.compare(previous, from, from + length, offset, offset + length) !== 0) return packet;

  const frame = Buffer.allocUnsafe(packet.length - length + 2);
  packet.copy(frame, 0, 0, headerSize);
  frame[6] = sharedTicsPacket;
  frame[headerSize] = shareFrom;
  frame[headerSize + 1] = count;
  packet.copy(frame, sharedHeaderSize, headerSize, offset);
  packet.copy(frame, offset + 2, offset + length);
  return frame;
}

export function restoreServerTics(frame, previous, maxPacketSize) {
  if (frame.length < sharedHeaderSize) return null;
  const current = readTics(frame);
  const prior = readTics(previous);
  if (!current || !prior || prior.end > previous.length || current.stride !== prior.stride) return null;

  const first = frame[headerSize];
  const count = frame[headerSize + 1];
  const from = ((current.start - prior.start) | 0) + first;
  if (!count || first + count > current.count || from < 0 || from + count > prior.count) return null;

  const offset = headerSize + first * current.stride;
  const source = headerSize + from * current.stride;
  const length = count * current.stride;
  const size = frame.length + length - 2;
  if (offset + 2 > frame.length || current.end > size || size > maxPacketSize) return null;

  const packet = new Uint8Array(size);
  packet.set(frame.subarray(0, headerSize));
  packet[6] = serverTicsPacket;
  packet.set(frame.subarray(sharedHeaderSize, offset + 2), headerSize);
  packet.set(previous.subarray(source, source + length), offset);
  packet.set(frame.subarray(offset + 2), offset + length);
  return packet;
}
