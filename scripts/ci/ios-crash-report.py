#!/usr/bin/env python3
"""Le message et la pile d'un rapport de plantage Apple (.ips), en clair.

    python3 scripts/ci/ios-crash-report.py <rapport.ips>

Un .ips est une ligne d'en-tête JSON suivie d'un corps JSON.
"""
import json
import sys


def frames(thread, images):
    for index, frame in enumerate(thread.get("frames", [])[:45]):
        image = images[frame["imageIndex"]].get("name", "?") if frame.get("imageIndex", -1) < len(images) else "?"
        where = f' ({frame["sourceFile"]}:{frame.get("sourceLine", "?")})' if frame.get("sourceFile") else ""
        yield f'  {index:2} {image}  {frame.get("symbol", hex(frame.get("imageOffset", 0)))}{where}'


def main(path):
    with open(path, encoding="utf-8") as report:
        report.readline()
        body = json.loads(report.read())
    print(body.get("procName"), body.get("captureTime"), json.dumps(body.get("exception", {})))
    for source, lines in (body.get("asi") or {}).items():
        print(f"{source}: " + " | ".join(lines))
    images = body.get("usedImages", [])
    for thread in body.get("threads", []):
        if thread.get("triggered"):
            print(f'fil {thread.get("name") or thread.get("queue") or thread.get("id")}')
            print("\n".join(frames(thread, images)))
    if body.get("lastExceptionBacktrace"):
        print("exception :")
        print("\n".join(frames({"frames": body["lastExceptionBacktrace"]}, images)))


if __name__ == "__main__":
    main(sys.argv[1])
