import sys
from pathlib import Path

output = Path(sys.argv[1])
assets = Path(sys.argv[2])
with output.open("w", encoding="ascii") as generated:
    for filename in ("index.html", "style.css", "app.js", "library.js"):
        data = (assets / filename).read_bytes()
        symbol = filename.replace(".", "_")
        generated.write(f"static const unsigned char {symbol}[] = {{\n")
        for offset in range(0, len(data), 16):
            line = ", ".join(str(byte) for byte in data[offset:offset + 16])
            generated.write(f"    {line},\n")
        generated.write(f"}};\nstatic const size_t {symbol}_len = sizeof({symbol});\n")
