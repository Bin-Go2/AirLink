"""Generate a prespecified schedule and field notes for one AirLink O4 cohort.
No device connection. The sheet is a plan, not an observation or flight command.
"""

from pathlib import Path
import argparse
import random
import csv
import hashlib
import json


def schedule(aircraft, mode, stage, seed, groups=None, first=1):
    plan = []
    rng = random.Random(seed)
    # Each split is block-balanced AB/BA. Do not split a site-day across groups.
    pilot = stage == "pilot"
    parts = ["pilot"] * 2 if pilot else ["train"] * 12 + ["cal"] * 6 + ["test"] * 12
    if stage == "observation":
        groups = 12 if groups is None else groups
        if (
            not isinstance(groups, int)
            or not 1 <= groups <= 400
            or not 1 <= first <= 999999
        ):
            raise ValueError(
                "Choose 1..400 independent routine flight records per observation batch."
            )
        code = (
            "O"
            + ("S" if aircraft == "Air3S" else "A")
            + ("F" if mode == "fixed" else "U")
        )
        for j in range(groups):
            block = code + f"{first + j:06d}"
            plan.append(
                dict(
                    run_id=block + "R1",
                    block_id=block,
                    split="test",
                    aircraft=aircraft,
                    rc="RC2",
                    mode=mode,
                    position=1,
                    paired_layout="observed",
                    planned_GHz="auto" if mode == "auto" else "unassigned",
                    planned_seconds=180,
                    planned_direct_mark_seconds="",
                    site_id="",
                    date="",
                    actual_GHz="",
                    actual_center_MHz="",
                    actual_width_MHz="",
                    verified_by="",
                    actual_duration_ms="",
                    mean_background_class="",
                    qc_status="",
                    notes="",
                )
            )
        return plan
    if stage == "test":
        if (
            not isinstance(groups, int)
            or not 1 <= groups <= 80
            or not 1 <= first <= 999999
        ):
            raise ValueError(
                "An additional test batch requires 1..80 groups and a positive starting group ID."
            )
        parts = ["test"] * groups
        rng = random.Random(str(seed) + "-extension-" + str(first))
    elif groups is not None or first != 1:
        raise ValueError("Use --groups and --first only with --stage test.")
    length = 60 if pilot else 180
    code = (
        ("P" if pilot else "V")
        + ("S" if aircraft == "Air3S" else "A")
        + ("F" if mode == "fixed" else "U")
    )
    for j, part in enumerate(parts):
        block = (
            "X" + code[1:] + f"{j + first:06d}"
            if stage == "test"
            else code + f"{j + 1:02}"
        )
        reps = ["G0", "G1", "G2"]
        rng.shuffle(reps)
        for k, geometry in enumerate(reps):
            tunes = ["2.4", "5.8"] if mode == "fixed" else ["auto", "auto"]
            if (j + k + first - 1) % 2:
                tunes.reverse()
            for slot, target in enumerate(tunes):
                trial = 2 * k + slot + 1
                run = block + f"R{trial}"
                if length == 60:
                    markers = [2, 15, 30, 45, 58]
                else:
                    markers = [2, 45, 90, 135, 178]
                plan.append(
                    dict(
                        run_id=run,
                        block_id=block,
                        split=part,
                        aircraft=aircraft,
                        rc="RC2",
                        mode=mode,
                        position=trial,
                        paired_layout=geometry,
                        planned_GHz=target,
                        planned_seconds=length,
                        planned_direct_mark_seconds=" ".join(map(str, markers)),
                        site_id="",
                        date="",
                        actual_GHz="",
                        actual_center_MHz="",
                        actual_width_MHz="",
                        verified_by="",
                        actual_duration_ms="",
                        mean_background_class="",
                        qc_status="",
                        notes="",
                    )
                )
    return plan


LOG_COLUMNS = {
    "settings": "run_id,video_filename_alias,optical_refresh_hz,camera_capture_fps,playback_speed,screen_record_on,aircraft,air_fw,rc_fw,fly_version,region,profile_id,mode,view_fps,transmission_bit_depth,enhanced_4g,rc_wifi,rc_bt,air_temp_C,ambient_temp_C,power_state,separation_m,height_m,ground_yaw,air_yaw,pattern,observer,analyst,cal_id,stopping_reason",
    "calibration": "cal_id,start_utc,radio_band_GHz,instrument_alias,measurement_plane,signal_reference,background_reference,reference_transfer,center_MHz,instantaneous_bandwidth_MHz,sample_rate,rbw_hz,integration_ms,antenna,filter,calibrator_id,clock_id,rf_gate_source,rf_gain_db,overload_test,noise_termination,reference_N_dBm,before_reference_dB,after_reference_dB,s_error_db,d_error_db,n_error_db,sync_error_ms,raw_sha256,notes",
    "exceptions": "run_id,video_start_ms,video_end_ms,rf_start_ms,rf_end_ms,reason,channel_confirmed,decision,analyst",
    "links": "run_id,elapsed_ms,source,actual_band,center_mhz,bw_mhz,downlink_indicator,unit,tx_rx_gate,notes",
}


def write(folder, aircraft, mode, stage, seed, groups=None, first=1):
    if folder.exists() and any(folder.iterdir()):
        raise ValueError("Use a fresh folder.")
    folder.mkdir(parents=True, exist_ok=True)
    data = schedule(aircraft, mode, stage, seed, groups, first)
    table = folder / "schedule.csv"
    with table.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(data[0]))
        w.writeheader()
        w.writerows(data)
    for name, columns in LOG_COLUMNS.items():
        with (folder / (name + ".csv")).open(
            "w", encoding="utf-8-sig", newline=""
        ) as f:
            writer = csv.writer(f)
            writer.writerow(columns.split(","))
            if name == "settings":
                for r in data:
                    writer.writerow([r["run_id"]] + [""] * columns.count(","))
    runtime = sum(x["planned_seconds"] for x in data)
    plan = dict(
        aircraft=aircraft,
        mode=mode,
        phase=stage,
        seed=seed,
        total_runs=len(data),
        scheduled_seconds=runtime,
        video_GB_at_100Mbps=round(runtime * 100 / 8 / 1000, 3),
        RF_intervals_at_1ms=runtime * 1000,
        schedule_sha256=hashlib.sha256(table.read_bytes()).hexdigest(),
        scope="Plan only. Pilot rows are deliberately ineligible for risk fitting. Verify actual channels. Preassign independent site-days. Archive all attempts, including failed runs.",
    )
    if stage == "test":
        plan.update(groups=groups, first=first)
    if stage == "observation":
        plan.update(
            groups=len(data),
            first=first,
            scope="Pre-existing or independently scheduled routine observations only. No new flights, route changes, fault induction or pilot actions required. Use the predefined time origin, include early terminations. Test only. No planned frequency or antenna manipulation.",
        )
        header = "run_id,record_id,selection_order,predefined_start_reference,observed_seconds,stop_reason,rc_screen_evidence,onboard_source_evidence,source_to_display_alignment,relative_timing_error_ms,clock_evidence,rf_available,rf_isolation_record,phase,aircraft_alias,rc_alias,scene_class,visibility,orientation_evidence,movement_ambiguities,independent_site,reviewer_a,reviewer_b,adjudication_record,consent_reference,notes"
        with (folder / "observation.csv").open(
            "w", encoding="utf-8-sig", newline=""
        ) as f:
            w = csv.writer(f)
            w.writerow(header.split(","))
            for i, r in enumerate(data):
                w.writerow(
                    [r["run_id"], "", first + i] + [""] * (header.count(",") - 2)
                )
    (folder / "plan.json").write_text(json.dumps(plan, indent=2) + "\n")
    return plan


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("output", type=Path)
    p.add_argument("--aircraft", choices=["Air3", "Air3S"], default="Air3S")
    p.add_argument("--mode", choices=["fixed", "auto"], default="fixed")
    p.add_argument(
        "--stage", choices=["pilot", "study", "test", "observation"], default="pilot"
    )
    p.add_argument("--seed", type=int, default=404)
    p.add_argument(
        "--groups",
        type=int,
        help="For --stage test choose 1..80 site-days x 6 runs. For observation choose 1..400 site-days x 1 record.",
    )
    p.add_argument(
        "--first",
        type=int,
        default=1,
        help="First additional test group number. Never reuse it across batches.",
    )
    a = p.parse_args()
    print(
        json.dumps(
            write(a.output, a.aircraft, a.mode, a.stage, a.seed, a.groups, a.first),
            indent=2,
        )
    )
