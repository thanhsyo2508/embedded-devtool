#!/usr/bin/env python3
"""Expose a physical COM port or a simulated device to EDT Android over TCP."""

import argparse
import asyncio


async def serve_client(reader, writer, args, serial_port):
    peer = writer.get_extra_info("peername")
    print(f"Android client connected: {peer}")

    async def forward_serial():
        while not reader.at_eof():
            data = await reader.read(4096)
            if not data:
                break
            if serial_port:
                await asyncio.to_thread(serial_port.write, data)
            elif args.simulate:
                writer.write(b"[SIM RX] " + data.replace(b"\r", b"\\r").replace(b"\n", b"\\n") + b"\n")
                await writer.drain()

    async def send_simulated_data():
        counter = 0
        while True:
            counter += 1
            ending = b"" if args.no_newline else b"\r\n"
            payload = f"{{\"sensor\":\"demo\",\"value\":{20 + (counter % 17)},\"seq\":{counter}}}".encode() + ending
            writer.write(payload)
            await writer.drain()
            await asyncio.sleep(args.interval)

    async def read_physical_serial():
        while True:
            data = await asyncio.to_thread(serial_port.read, 4096)
            if data:
                writer.write(data)
                await writer.drain()

    tasks = [asyncio.create_task(forward_serial())]
    if args.simulate:
        tasks.append(asyncio.create_task(send_simulated_data()))
    elif serial_port:
        tasks.append(asyncio.create_task(read_physical_serial()))
    try:
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in pending:
            task.cancel()
        for task in done:
            task.result()
    except (ConnectionError, asyncio.CancelledError):
        pass
    finally:
        writer.close()
        try:
            await writer.wait_closed()
        except ConnectionError:
            pass
        print(f"Android client disconnected: {peer}")


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="0.0.0.0", help="TCP listen address")
    parser.add_argument("--port", type=int, default=3333, help="TCP port")
    parser.add_argument("--serial", help="Physical serial port, for example COM5")
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--simulate", action="store_true", help="Generate sample sensor data without hardware")
    parser.add_argument("--no-newline", action="store_true", help="Omit CR/LF from simulated RX records")
    parser.add_argument("--interval", type=float, default=0.5, help="Seconds between simulated records")
    args = parser.parse_args()
    if not args.simulate and not args.serial:
        parser.error("provide --serial COMx or --simulate")
    if args.interval <= 0:
        parser.error("--interval must be greater than zero")
    if args.no_newline and not args.simulate:
        parser.error("--no-newline requires --simulate")

    serial_port = None
    if args.serial:
        try:
            import serial
        except ImportError as error:
            raise SystemExit("pyserial missing. Run: python -m pip install -r requirements.txt") from error
        serial_port = serial.Serial(args.serial, args.baud, timeout=0.2)
        print(f"Opened {args.serial} at {args.baud} baud")

    server = await asyncio.start_server(
        lambda reader, writer: serve_client(reader, writer, args, serial_port), args.host, args.port
    )
    addresses = ", ".join(str(sock.getsockname()) for sock in server.sockets or [])
    print(f"Serial TCP bridge listening on {addresses}")
    if args.simulate:
        print("Simulator mode: JSON sensor samples every 0.5 seconds; sent commands are echoed")
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("Bridge stopped")
