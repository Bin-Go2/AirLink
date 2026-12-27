# AirLink

[![Build, reproduce and verify](https://github.com/Bin-Go2/AirLink/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/Bin-Go2/AirLink/actions/workflows/checks.yml)

[简体中文](README.md) · [Releases](https://github.com/Bin-Go2/AirLink/releases/latest) · [Contributing](CONTRIBUTING.md) · [Citation](CITATION.cff)

An offline lab for UAV point-to-point video links. Explore how propagation, burst interference and video deadlines interact. Compare the assumptions against public transmitter tests and environmental measurements, then align your own passive observations with the controller display. The applications and detailed manuals are in Simplified Chinese.

![AirLink simulation view](docs/assets/dashboard.png)

## Try it without hardware

Download the [offline edition](https://github.com/Bin-Go2/AirLink/releases/latest/download/AirLink-Offline.zip) or [the full source tree](https://github.com/Bin-Go2/AirLink/archive/refs/heads/main.zip). Extract the whole directory. Open **Start.html** in a desktop browser. No account, radio or server is required. If local files are restricted, run `node tools/serve.mjs --lab` in the project directory, then visit [localhost](http://127.0.0.1:3000/).

| Question | Experiment |
| --- | --- |
| How can two sources with the same average power cause different frame losses? | Compare short and long bursts in the [simulator](dist/index.html). Inspect the channel, SINR, queue and frame dependency views. See the [model](docs/model.md). |
| Which observations are specific to the devices? | The [O4 workbench](dist/AirLink-O4.html) separates public Air 3, Air 3S and RC 2 certification results from NIST spectrum observations. Review the [source index](docs/o4_sources.csv) and [blind evaluation procedure](docs/o4.md). |
| When can two sensors separate signal and interference? | Use [RF8 Design](measure/Design.html) to change the measurement error and relative response. Compare weak interference with the effect of moving a sensor without recalibration. |
| Can I link screen events to both power traces? | Open [Replay](measure/Practice/Replay.html) and load the matching [synthetic clip](measure/Practice/Sync-test.mp4). The [RF8 package](measure/README.md) includes Pico firmware, Python collection tools and an optional [dual-receiver extension](measure/lab/README.md). |

## Reproduce a run

The bundled commands require Node.js 20 or newer. For a fresh build we test with Node.js 24. Use new output directories.

```sh
node dist/airlink.mjs 0 run/sim
node dist/o4.mjs demo run/o4
node dist/o4.mjs --help

npm ci
npm run check
npm test
npm run build
```

For the RF8 synthetic checks, use a Python 3.12 virtual environment. Only the last command below requires FFmpeg with libx264 and ffprobe.

```sh
cd measure
python -m pip install -r requirements.txt
python -m rfmeasure demo demo01
python -m tools.rehearsal practice01
```

## Limits, scope and licensing

The public records do not contain paired, ground-truth DJI receive measurements and labelled display failures. No field accuracy for stutter, corruption, video outages or control loss has been established. The passive sensors see total energy, including nearby controller transmissions. Only a fixed, independently calibrated setup can produce conditional component estimates. Field mode does not infer the active link or recover internal receiver SINR. Do not use model outputs for safety decisions.

Use authorized, passive setups only. Remove propellers for stationary measurements and use a dedicated observer during normal flights. Do not attempt to cause a link failure or transmit interference. Keep real footage, precise locations and device identifiers outside the repository. See [security and privacy](SECURITY.md).

Original project code and documentation are [MIT licensed](LICENSE) unless otherwise marked. The optional [laboratory extension](measure/lab/COPYING.txt) is GPL-3.0-or-later. Third-party components and data remain subject to their own terms. See [project notices](THIRD_PARTY_NOTICES.md) and [RF8 notices](measure/THIRD_PARTY_NOTICES.md). AirLink is independent of DJI, BJTU, NIST and instrument vendors.
