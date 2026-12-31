import * as net from 'net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AdbProtocolClient,
  encodeAdbCommand,
  parseDevicesOutput,
} from '../src/adb/adbProtocol';

function encodePayload(payload: string): Buffer {
  const buf = Buffer.from(payload, 'utf8');
  const len = buf.length.toString(16).padStart(4, '0');
  return Buffer.concat([Buffer.from(len, 'ascii'), buf]);
}

describe('ADB Protocol', () => {
  let server: net.Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it('encodes commands with 4-digit hex length prefix', () => {
    expect(encodeAdbCommand('host:version').toString('ascii')).toBe('000chost:version');
    expect(encodeAdbCommand('host:devices-l').toString('ascii')).toBe('000ehost:devices-l');
  });

  it('parses host:devices-l and track-devices output', () => {
    const sample = [
      'emulator-5554          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:1',
      'R58M12345AB            device usb:1-1 product:beyond1 model:SM_G973F device:beyond1 transport_id:2',
      '192.168.1.50:5555      unauthorized',
    ].join('\n');

    const devices = parseDevicesOutput(sample);
    expect(devices).toHaveLength(3);

    expect(devices[0]).toMatchObject({
      serial: 'emulator-5554',
      state: 'device',
      isEmulator: true,
      model: 'sdk gphone64 x86 64',
      transportId: '1',
    });

    expect(devices[1]).toMatchObject({
      serial: 'R58M12345AB',
      state: 'device',
      isEmulator: false,
      model: 'SM G973F',
    });

    expect(devices[2]).toMatchObject({
      serial: '192.168.1.50:5555',
      state: 'unauthorized',
      isEmulator: false,
    });
  });

  it('communicates with a mock ADB TCP server for version and listDevices', async () => {
    server = net.createServer((socket) => {
      socket.on('data', (data) => {
        const msg = data.toString('utf8');
        if (msg.endsWith('host:version')) {
          socket.write(Buffer.concat([Buffer.from('OKAY'), encodePayload('0029')]));
        } else if (msg.endsWith('host:devices-l')) {
          const payload = 'emulator-5554 device model:Pixel_8 transport_id:4\n';
          socket.write(Buffer.concat([Buffer.from('OKAY'), encodePayload(payload)]));
        }
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as net.AddressInfo;

    const client = new AdbProtocolClient('127.0.0.1', address.port);
    expect(await client.getServerVersion()).toBe(41);

    const devices = await client.listDevices();
    expect(devices).toHaveLength(1);
    expect(devices[0].serial).toBe('emulator-5554');
    expect(devices[0].model).toBe('Pixel 8');
  });
});
