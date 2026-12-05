/**
 * Tests for turning the campus BMP list into facility rows. No database needed:
 *
 *   pnpm test:server
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isUnassignedBmpNumber } from "../../src/mapping/shared/dataset";
import type { BMP } from "../../src/mapping/shared/types";
import { facilitySeedRows } from "./facilitySeed";

const bmp = (overrides: Partial<BMP>): BMP => ({
  id: "1",
  bmpName: "Library Pond",
  facilityType: "Wet Pond",
  ms4BMPId: "",
  swmTrackingNumber: "",
  mdeSFNumber: "",
  outfallPoint: "A",
  drainageArea: "A1",
  latitude: 39.25597,
  longitude: -76.7121,
  ...overrides,
} as BMP);

describe("facilitySeedRows", () => {
  test("a real MS4 ID is the bmp_number; a blank one is marked as unassigned", () => {
    const { rows } = facilitySeedRows([bmp({ ms4BMPId: "UMBC92BMP0001" }), bmp({ id: "2" })]);
    assert.equal(rows[0].bmp_number, "UMBC92BMP0001");
    assert.equal(rows[1].bmp_number, "UNASSIGNED-2");
    assert.equal(isUnassignedBmpNumber(rows[0].bmp_number), false);
    assert.equal(isUnassignedBmpNumber(rows[1].bmp_number), true);
  });

  test("repeated ids stay distinct, as they do on the map", () => {
    const { rows } = facilitySeedRows([bmp({ id: "3" }), bmp({ id: "3" })]);
    assert.deepEqual(rows.map((r) => r.bmp_number), ["UNASSIGNED-3", "UNASSIGNED-3#2"]);
  });

  test("a record with no name or type is skipped, not stored", () => {
    const { rows, skipped } = facilitySeedRows([
      bmp({ id: "", bmpName: "", facilityType: "", swmTrackingNumber: "02-SF-0009-01" }),
      bmp({ id: "2", facilityType: " " }),
    ]);
    assert.deepEqual(rows, []);
    assert.deepEqual(skipped, ["02-SF-0009-01", "2"]);
  });

  test("the three spellings of Non-Rooftop Disconnection become one", () => {
    const { rows } = facilitySeedRows(
      ["Non-Rooftop Disconnection", "NonRooftop Disconnection", "Non-Rooftop Disconnect"]
        .map((facilityType, i) => bmp({ id: String(i), facilityType })),
    );
    assert.deepEqual([...new Set(rows.map((r) => r.type_name))], ["Non-Rooftop Disconnection"]);
  });

  test("0, NaN and out-of-range coordinates, and N/A text, become NULL", () => {
    const { rows } = facilitySeedRows([
      bmp({ latitude: 0, longitude: 0, outfallPoint: "N/A", drainageArea: " " }),
      bmp({ id: "2", latitude: Number.NaN, longitude: 200 }),
    ]);
    assert.deepEqual(
      [rows[0].latitude, rows[0].longitude, rows[0].outfall_point, rows[0].drainage_area_code],
      [null, null, null, null],
    );
    assert.deepEqual([rows[1].latitude, rows[1].longitude], [null, null]);
  });

  test("the real campus list gives one unique row per named record", async () => {
    const records = JSON.parse(
      await readFile(new URL("../../public/mapping/bmp_data.json", import.meta.url), "utf8"),
    ) as BMP[];
    const { rows, skipped } = facilitySeedRows(records);
    assert.equal(rows.length + skipped.length, records.length);
    assert.equal(new Set(rows.map((r) => r.bmp_number)).size, rows.length);
    assert.deepEqual(skipped, ["02-SF-0009-01"]);
  });
});
