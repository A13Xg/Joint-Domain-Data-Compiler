# `.gpb` files: formats, schemas and sources

`.gpb` is not one format. Unrelated programs use the extension, so JDDC decides by a file's
content, never its name. This document records each format, its owner, its layout, and where that
information came from.

Sources were read on 2026-12-28. Evidence tiers:

| Tier | Meaning |
|---|---|
| **[S]** Specified | From the owner's own documentation or source code. |
| **[O]** Observed | Worked out from real files, with every length closing exactly. No public specification. |
| **[N]** Not published | The format exists; its layout is not public. |

## Which ones matter

There are no usage figures for any of these, so this order is a judgement about relevance to
flight and GPS data, not a measurement.

| Format | Owner | Holds | Layout | JDDC |
|---|---|---|---|---|
| [FalconView GPS recording](#1-falconview-gps-recording) | Georgia Tech Research Institute | NMEA track | [O] | **Imports** |
| [JDDC GPB1](#2-jddc-gpb1) | This project | Numeric track | [S] | **Imports and exports** |
| [NovAtel Waypoint GPB](#3-novatel-waypoint-gpb) | NovAtel / Hexagon | Raw GNSS measurements | [N] | Rejects |
| [Dell Axim GPB](#4-dell-axim-gpb) | Dell Axim Navigation System (discontinued) | GPS track | [S] record, [O] file | Rejects |
| [VidaOne GPB](#5-vidaone-gpb) | VidaOne (obsolete) | Positions only | [S] via GPSBabel | Rejects |

NovAtel's is the main format still in professional use under this name. FalconView's is the one
found in this project's own flight recordings.

## Telling them apart

| First bytes | Format |
|---|---|
| `46 56 57 47 50 53` ("FVWGPS") | FalconView |
| `47 50 42 31` ("GPB1") | JDDC. Gran Turismo files use lowercase `gpb1`. |
| `01 00 00 00 58 01 00 00`, and a size divisible by 344 | Dell Axim |
| No signature, size divisible by 20 or 24, plausible coordinates | Possibly VidaOne. Weak evidence: never detect it automatically. |
| Anything else | Unknown, possibly NovAtel. Reject it. |

## 1. FalconView GPS recording

**Evidence: [O]**, from two recordings. One matches a separate NMEA
log of the same flight at every point. No public description was found, and the string `FVWGPS` does
not appear in [Peregrine](https://github.com/ChrisABailey/Peregrine), a port of FalconView's
open-source code. Importer: `src/core/parsers/falconview.ts`. Test: `test/falconview-gpb.ts`.

Everything is little-endian.

```
file   : "FVWGPS"  header[4]  chunk*
chunk  : tag[4] ASCII   uint32 length   payload[length]
```

`header` is `03 20 05 00` in both files. Its meaning is unknown and it is not checked.

| Chunk | Payload | Meaning |
|---|---|---|
| `TRL0` | `uint32 pointCount`, then the point records below | The track. The only chunk JDDC reads. |
| `CTRK` | 4 bytes | Unknown, presumed display setting |
| `OPT5` | about 101 bytes | Display options, including the aircraft symbol's name |
| `BEP3` | 48 bytes | Unknown, presumed display setting |
| `RNGB` | 4 bytes | Unknown, presumed display setting |
| `META` | `uint32 count`, then per point `uint32 byteLength` + UTF-16LE text | `<MetaInfo>` with satellite count, PRN, elevation, azimuth and signal strength |
| `LNKS` | `uint32 count`, then 4 bytes per point | Unknown; all zero in both files |

Each `TRL0` point is four strings, each a `uint32` length followed by ASCII:

| # | Content |
|---|---|
| 1 | Empty in both files |
| 2 | `$GPGGA`: time, position, altitude |
| 3 | `$GPRMC`: date, time, position, speed, course |
| 4 | `$GPVTG`: course and speed |

Notes:

- Positions are ordinary checksummed NMEA 0183, decoded by the same parser as `.gps` files.
- The GGA satellite count is a constant `04`; the real, varying count is only in `META`. JDDC drops
  a constant count, with a warning, rather than import it as a measurement.
- The first `META` record is cut short at 109 bytes in both files.
- With only two samples, other FalconView versions may differ. The importer rejects a damaged track
  or a second `TRL0`, and warns about damage or leftover bytes after the track.

## 2. JDDC GPB1

**Evidence: [S]**. JDDC's own compact numeric container. The authoritative layout is the header
comment of `src/core/parsers/gpb.ts`. Little-endian.

| Field | Type | Notes |
|---|---|---|
| magic | 4 bytes | `GPB1` |
| version | uint8 | 1 |
| flags | uint8 | bit 0: has time; bit 1: has elevation |
| name | uint16 length + UTF-8 | Track name |
| channels | uint16 count, then uint8 length + UTF-8 each | Extra numeric channels |
| pointCount | uint32 | |
| point | float64 lat, float64 lon, [float32 elevation], [float64 epoch ms], float32 per channel | Degrees, metres, UTC |

It does not store provenance, quality flags, text channels or metadata. Missing values are written
as `0`, which is a known defect: see item 1 in [`ROADMAP.md`](../ROADMAP.md). Use `.jddc-project`
to keep everything.

## 3. NovAtel Waypoint GPB

**Evidence: purpose [S], layout [N].** Used by GrafNav, GrafNet and Inertial Explorer. NovAtel says
raw code, carrier and Doppler measurements are converted to a GPB file, which also holds a position
for each epoch, the date and the time. Its companion `.epp` file is ASCII broadcast ephemeris.
NovAtel's public page gives no layout.

To use this data in JDDC, open it in NovAtel's software and export the solution as text, then import
that as CSV. Supporting it directly would need the layout from NovAtel.

## 4. Dell Axim GPB

**Evidence: record [S], file framing [O]** from GPSBabel's 12-point sample.

There is no file header. The file is a run of 344-byte records, and each is Microsoft's documented
Windows Mobile `GPS_POSITION` structure, little-endian. The structure's size with 12 satellite slots
is exactly 344 bytes, and `dwSize` holds 344 in every sample record.

| Offset | Type | Field | Unit |
|---:|---|---|---|
| 0 | uint32 | `dwVersion` | 1 |
| 4 | uint32 | `dwSize` | 344 |
| 8 | uint32 | `dwValidFields` | bit mask: which fields are valid |
| 12 | uint32 | `dwFlags` | |
| 16 | 8 × uint16 | `stUTCTime`: year, month, weekday, day, hour, minute, second, ms | UTC |
| 32 | float64 | `dblLatitude` | degrees, north positive |
| 40 | float64 | `dblLongitude` | degrees, east positive |
| 48 | float32 | `flSpeed` | knots |
| 52 | float32 | `flHeading` | degrees true |
| 56 | float64 | `dblMagneticVariation` | degrees |
| 64 | float32 | `flAltitudeWRTSeaLevel` | metres |
| 68 | float32 | `flAltitudeWRTEllipsoid` | metres |
| 72 | 3 × uint32 | fix quality, fix type, selection type | |
| 84 | float32 | PDOP | |
| 88 | float32 | HDOP | |
| 92 | float32 | VDOP | |
| 96 | uint32 | satellites used | |
| 100 | 12 × uint32 | PRNs used | |
| 148 | uint32 | satellites in view | |
| 152 | 4 × 12 × uint32 | PRN, elevation, azimuth, signal-to-noise ratio in view | |

GPSBabel labels offsets 84, 88 and 92 as HDOP, VDOP and PDOP. Microsoft's order is used here because
the sample fits it: PDOP² should equal HDOP² + VDOP², and 13.3² ≈ 6.2² + 11.7².

In the sample, offset 68 holds 19 m where sea-level altitude is 320 m. That is not a believable
ellipsoid height, so do not trust that field without more samples.

## 5. VidaOne GPB

**Evidence: [S]** from GPSBabel's reader; checked against its 64-point sample. An obsolete Pocket PC
program. No header and no timestamps.

| Version | Record | Size |
|---|---|---:|
| 1 | float64 lat, float64 lon, float32 reserved | 20 |
| 2 | float64 lat, float64 lon, float32 altitude, float32 reserved | 24 |

The file does not say which version it is, so a reader must be told.

## Same name, different thing

| Name | What it is |
|---|---|
| Gran Turismo GpbData | Game asset container (`gpb1`, `gpb2`, `3bpg`, `4bpg`). Not GPS. |
| GeoPackage Binary | A geometry blob inside a `.gpkg` database, starting `47 50` ("GP"). Not a file. |
| Google Protocol Buffers | An encoding sometimes shortened to "GPB". It has no signature and needs its schema. |

## Samples

FalconView samples are the project owner's own recordings and are not in the repository. The two
below come from GPSBabel's test data (GPL-2.0-or-later), so they are linked rather than committed. Local copies
belong in `sampleData/GPB/`, which Git ignores.

| File | Points | SHA-256 |
|---|---:|---|
| [`axim-sample.gpb`](https://github.com/GPSBabel/gpsbabel/blob/gpsbabel_1_7_0/reference/track/axim-sample.gpb) | 12 | `ba4278e6d7c4fa16128dc10f3fb0558922df37163290655b9011363725e0972c` |
| [`vidaone.gpb`](https://github.com/GPSBabel/gpsbabel/blob/gpsbabel_1_7_0/reference/track/vidaone.gpb) | 64 | `ae542dc974427a6a57001d3a5dae512a9d9905c6a9a018d9a7765e130cbcc917` |

No public NovAtel or FalconView sample was found.

## Sources

- NovAtel, [GPB File](https://docs.novatel.com/Waypoint/Content/File_Formats/GPB_File.htm) and
  [EPP File](https://docs.novatel.com/Waypoint/Content/File_Formats/EPP_File.htm)
- Microsoft, [`GPS_POSITION`](https://learn.microsoft.com/en-us/previous-versions/bb202062(v=msdn.10))
- GPSBabel 1.7.0, [`axim_gpb.cc`](https://github.com/GPSBabel/gpsbabel/blob/gpsbabel_1_7_0/deprecated/axim_gpb.cc),
  [`vidaone.cc`](https://github.com/GPSBabel/gpsbabel/blob/gpsbabel_1_7_0/vidaone.cc) and the
  [VidaOne format page](https://www.gpsbabel.org/htmldoc-1.7.0/fmt_vidaone.html)
- FalconView, [GTRI SDK page](https://sites.gatech.edu/falconview/?p=116) (says the SDK holds no
  source) and [Peregrine](https://github.com/ChrisABailey/Peregrine)
- Gran Turismo, [GpbData](https://nenkai.github.io/gt-modding-hub/formats/adhoc/gpb_gpbdata)
  (community wiki)
- OGC, [GeoPackage](https://www.geopackage.org/spec/), clause 2.1.3
- Google, [Protocol Buffers encoding](https://protobuf.dev/programming-guides/encoding/)
