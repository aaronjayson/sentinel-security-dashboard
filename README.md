# Sentinel — Local Security Dashboard

A dark, responsive cybersecurity-style dashboard for **read-only visibility into the computer running it**. Sentinel displays system resource usage, local socket connections, listening ports, and a small set of explainable review indicators.

> Sentinel is a learning and visibility project. It is not an antivirus product, vulnerability scanner, intrusion detection system, or guarantee that a device is secure.

## Features

- Live CPU, RAM, and system-drive utilization.
- Network upload/download rates and cumulative byte counters.
- Local network socket table with process, local/remote endpoints, and connection state.
- Listening-port inventory with wildcard-bind review indicators.
- Top processes by resident memory use.
- Explainable local review notices for wildcard listeners and high resource thresholds.
- Responsive dashboard with hand-drawn canvas charts; no charting framework required.
- Basic browser security headers and a loopback-only default server binding.

## Tech stack

- Python 3.10+
- Flask — local web application and JSON API
- psutil — read-only system and network telemetry
- HTML, CSS, and vanilla JavaScript — responsive dashboard

## Run on Windows 10/11

1. Install Python 3.10 or newer from [python.org](https://www.python.org/downloads/). During installation, enable **Add Python to PATH**.
2. Download or clone this repository.
3. Open the project folder in VS Code.
4. Double-click `run_windows.bat`, or run these commands in the VS Code terminal:

   ```powershell
   py -3 -m venv .venv
   .venv\Scripts\Activate.ps1
   python -m pip install --upgrade pip
   pip install -r requirements.txt
   python app.py
   ```

5. Open **http://127.0.0.1:5000** in your browser.
6. Press `Ctrl+C` in the terminal to stop Sentinel.

If PowerShell blocks activation, use Command Prompt and run `.venv\Scripts\activate.bat`, or launch `run_windows.bat`.

## Run on macOS / Linux

```bash
chmod +x run_unix.sh
./run_unix.sh
```

Then open **http://127.0.0.1:5000**.

## Run tests

```bash
python -m unittest discover -s tests -v
```

## API

| Route | Method | Purpose |
|---|---|---|
| `/` | GET | Dashboard UI |
| `/api/snapshot` | GET | Current local telemetry as JSON |
| `/health` | GET | Basic app health check |

## Privacy and safety design

- The server binds to `127.0.0.1`, so it is intended to be accessed only from the same computer.
- No remote host scanning, packet-content capture, credential collection, firewall changes, or automatic blocking is performed.
- Telemetry is read from the local operating system and returned to the local browser. No database or cloud service is used.
- Process and socket visibility varies by operating system and permissions. Some rows may be unavailable without elevated privileges; run with normal permissions first.
- A service bound to `0.0.0.0` or `::` is marked for review because it listens on all available interfaces. That may be normal for development tools and other services; verify before taking action.
- The dashboard does not send telemetry to a third party. The page uses local assets only and does not load third-party fonts or scripts.

## Project structure

```text
sentinel-security-dashboard/
├── app.py
├── requirements.txt
├── run_windows.bat
├── run_unix.sh
├── README.md
├── LICENSE
├── .gitignore
├── templates/
│   └── index.html
├── static/
│   ├── app.js
│   └── style.css
└── tests/
    └── test_app.py
```

## Known limitations

- Network socket visibility may be restricted by the OS.
- Traffic rates are measured from the machine-wide network counters, not per-process traffic.
- Review indicators are simple heuristics and can produce expected/benign findings.
- This project is a local development server, not intended for public internet deployment.

## Roadmap

- [ ] Optional per-process network attribution where supported by the OS.
- [ ] Configurable local review rules and trusted-port notes.
- [ ] Export a local diagnostic snapshot as JSON.
- [ ] Add platform-specific guidance for common listening services.

## License

MIT — see [LICENSE](LICENSE).
