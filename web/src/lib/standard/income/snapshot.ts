/**
 * Snapshot of the official BLS series behind the "Start from a typical
 * American" income presets (presets.ts). Committed so the calculator works
 * with no database rows, no worker run and no BLS API quota. The worker
 * (worker/src/income.ts) refreshes the same series from the BLS API into the
 * `bls_annual` table, at most once every 30 days, and the page merges those
 * rows over this snapshot (mergeSeries in presets.ts). New years (CE 2025,
 * CPS 2026...) then show up without a code change.
 *
 * Values: U.S. dollars per year (CE) or per week (CPS), exactly as BLS
 * publishes them. Recorded 2026-10-08 from FRED's mirror of the BLS series
 * (https://fred.stlouisfed.org/data/<ID>.txt, same IDs; CPS annual averages
 * carry an "A" suffix there). BLS's own pages (data.bls.gov, bls.gov/cex)
 * refused automated downloads from our network that day.
 *
 * Consumer Expenditure Surveys (CE), calendar-year means per consumer unit
 * ("household"). CE publishes means only, NO medians.
 *   CXU<item>LB<group>M
 *     item   INCAFTTX income after taxes (none for 2024: BLS's external tax
 *                     model wasn't updated for tax year 2024, see FAQ #41)
 *            INCBEFTX income before taxes
 *            TOTALEXP average annual expenditures
 *            INSPENSN personal insurance and pensions (Social Security
 *                     deductions, retirement contributions, life insurance):
 *                     counted as spending by CE, but taken out of a paycheck
 *                     before it lands, so presets.ts takes it out of both
 *                     income and spending to get TAKE-HOME pay.
 *     group  0101 all consumer units
 *            0102..0106 before-tax income quintiles, lowest..highest
 *            1202 self-employed, 1203 all wage and salary earners,
 *            1204 managers and professionals, 1205 technical, sales and
 *            clerical, 1206 service workers, 1207 construction workers and
 *            mechanics, 1208 operators, fabricators and laborers
 *            (occupation of the reference person)
 * Current Population Survey (CPS), annual averages of the quarterly series:
 * MEDIAN usual weekly earnings of full-time wage and salary workers, before
 * taxes, per worker. 2025 averages exclude October 2025 (no survey during the
 * federal shutdown).
 *   LEU0252881500 all, LEU0254524600 management/professional,
 *   LEU0254543400 service, LEU0254550200 sales and office,
 *   LEU0254557400 natural resources/construction/maintenance,
 *   LEU0254566200 production/transportation/material moving
 */

/** series id -> [first year, values for consecutive years]. */
const RAW: Record<string, [firstYear: number, values: number[]]> = {
  CXUINCAFTTXLB0101M: [2015, [60448, 64175, 63606, 67241, 71487, 74949, 78743, 82944, 87869]],
  CXUINCAFTTXLB0102M: [2015, [11416, 11832, 11933, 11695, 12236, 15140, 15909, 16247, 16171]],
  CXUINCAFTTXLB0103M: [2015, [28727, 29423, 30315, 31199, 32945, 36397, 37504, 39213, 40621]],
  CXUINCAFTTXLB0104M: [2015, [46807, 47681, 49339, 51211, 53123, 58001, 60957, 63380, 66606]],
  CXUINCAFTTXLB0105M: [2015, [72375, 75065, 77103, 79944, 83864, 89766, 93674, 99395, 104559]],
  CXUINCAFTTXLB0106M: [2015, [142446, 157215, 149504, 161954, 174777, 176094, 184804, 196510, 211042]],
  CXUINCAFTTXLB1202M: [2015, [89622, 108324, 93494, 113666, 110448, 110637, 110663, 121828, 131905]],
  CXUINCAFTTXLB1203M: [2015, [70312, 73570, 74293, 77697, 84254, 88309, 92751, 97182, 101561]],
  CXUINCAFTTXLB1204M: [2015, [92371, 95513, 97540, 100124, 112402, 111987, 119573, 124681, 129876]],
  CXUINCAFTTXLB1205M: [2015, [59765, 61620, 63611, 65333, 67267, 74873, 77034, 79765, 86085]],
  CXUINCAFTTXLB1206M: [2015, [49413, 51360, 52986, 59000, 59681, 66846, 68956, 72347, 70614]],
  CXUINCAFTTXLB1207M: [2015, [57436, 59490, 61173, 62934, 68234, 70015, 75504, 82056, 82258]],
  CXUINCAFTTXLB1208M: [2015, [56149, 68261, 57029, 59119, 65820, 63712, 66421, 70746, 74981]],
  CXUINCBEFTXLB0101M: [2015, [69627, 74664, 73573, 78635, 82852, 84352, 87432, 94003, 101805, 104207]],
  CXUINCBEFTXLB0102M: [2015, [10916, 11389, 11394, 11285, 12029, 13219, 13165, 14191, 15596, 16658]],
  CXUINCBEFTXLB0103M: [2015, [28343, 28976, 29821, 31237, 32768, 34550, 34767, 37441, 40751, 42925]],
  CXUINCBEFTXLB0104M: [2015, [49606, 50563, 52431, 54900, 56773, 59422, 61214, 65659, 71057, 74474]],
  CXUINCBEFTXLB0105M: [2015, [80813, 84173, 86363, 90478, 93390, 97221, 100527, 108730, 116717, 121548]],
  CXUINCBEFTXLB0106M: [2015, [177851, 198674, 188103, 204975, 218670, 218191, 226386, 244025, 264518, 264510]],
  CXUINCBEFTXLB1202M: [2015, [110918, 136997, 114026, 146075, 134345, 132856, 131993, 147179, 160758, 156094]],
  CXUINCBEFTXLB1203M: [2015, [82008, 86207, 87273, 91571, 98796, 99938, 104703, 111763, 118239, 123207]],
  CXUINCBEFTXLB1204M: [2015, [111909, 115329, 118115, 121879, 137660, 131207, 141403, 149604, 156572, 159844]],
  CXUINCBEFTXLB1205M: [2015, [67902, 69926, 72318, 75281, 75394, 82635, 83259, 88233, 97043, 101736]],
  CXUINCBEFTXLB1206M: [2015, [53779, 55871, 60965, 66478, 65516, 71446, 72163, 77509, 77173, 79573]],
  CXUINCBEFTXLB1207M: [2015, [63869, 66548, 68120, 71352, 76247, 74593, 80374, 89189, 91044, 94633]],
  CXUINCBEFTXLB1208M: [2015, [62406, 82695, 62579, 65134, 71950, 67156, 68852, 75253, 81388, 86770]],
  CXUTOTALEXPLB0101M: [2015, [55978, 57311, 60060, 61224, 63036, 61332, 66928, 72973, 77280, 78535]],
  CXUTOTALEXPLB0102M: [2015, [24470, 25138, 26019, 26399, 28672, 28732, 30869, 32618, 33776, 35046]],
  CXUTOTALEXPLB0103M: [2015, [35063, 36770, 39300, 39968, 40472, 39899, 43918, 47665, 48923, 50054]],
  CXUTOTALEXPLB0104M: [2015, [45912, 47664, 50470, 51729, 53045, 51554, 55914, 61956, 65487, 66900]],
  CXUTOTALEXPLB0105M: [2015, [63671, 64910, 67604, 69131, 71173, 71905, 75284, 81961, 87922, 89972]],
  CXUTOTALEXPLB0106M: [2015, [110508, 112221, 116988, 118781, 121571, 114839, 128213, 140657, 150093, 150342]],
  CXUTOTALEXPLB1202M: [2015, [78132, 83717, 81269, 88884, 86662, 82254, 88106, 96514, 106807, 104115]],
  CXUTOTALEXPLB1203M: [2015, [61634, 62025, 65107, 65834, 69099, 66895, 73134, 80073, 84863, 86124]],
  CXUTOTALEXPLB1204M: [2015, [78813, 79493, 82493, 83129, 86702, 80859, 91162, 98909, 104894, 103905]],
  CXUTOTALEXPLB1205M: [2015, [54270, 55935, 57667, 56671, 60179, 59147, 62845, 68591, 73936, 76958]],
  CXUTOTALEXPLB1206M: [2015, [46337, 44917, 49452, 51606, 53462, 53618, 57548, 63357, 65040, 65017]],
  CXUTOTALEXPLB1207M: [2015, [49941, 49163, 53116, 54386, 57906, 57418, 59547, 70609, 70166, 72099]],
  CXUTOTALEXPLB1208M: [2015, [48287, 48700, 51354, 50732, 54107, 52080, 54806, 59035, 62199, 65497]],
  CXUINSPENSNLB0101M: [2015, [6349, 6831, 6771, 7296, 7165, 7246, 7873, 8742, 9556, 9797]],
  CXUINSPENSNLB0102M: [2015, [592, 645, 655, 716, 619, 610, 539, 636, 713, 711]],
  CXUINSPENSNLB0103M: [2015, [1740, 1766, 2421, 2054, 2006, 2113, 2161, 2338, 2608, 2712]],
  CXUINSPENSNLB0104M: [2015, [3980, 4227, 4336, 4947, 4633, 4615, 5021, 5423, 5942, 6248]],
  CXUINSPENSNLB0105M: [2015, [7667, 8262, 8215, 8618, 8647, 9020, 9436, 10771, 11878, 11934]],
  CXUINSPENSNLB0106M: [2015, [17699, 19302, 18253, 20112, 19861, 19952, 22096, 24543, 26604, 27279]],
  CXUINSPENSNLB1202M: [2015, [12452, 15187, 12660, 15992, 13889, 13350, 14004, 15372, 17767, 17142]],
  CXUINSPENSNLB1203M: [2015, [8035, 8363, 8436, 8879, 9145, 9310, 10357, 11369, 12350, 12801]],
  CXUINSPENSNLB1204M: [2015, [11407, 11984, 11997, 12199, 12872, 12679, 14554, 15855, 17233, 17288]],
  CXUINSPENSNLB1205M: [2015, [6503, 6476, 6693, 7247, 7064, 7560, 8128, 8858, 9730, 10462]],
  CXUINSPENSNLB1206M: [2015, [4752, 4984, 5470, 6039, 5789, 6020, 6347, 6967, 7083, 7427]],
  CXUINSPENSNLB1207M: [2015, [5769, 6029, 6073, 6639, 6978, 6583, 7317, 8480, 8601, 8720]],
  CXUINSPENSNLB1208M: [2015, [5969, 6633, 5528, 5795, 6466, 6000, 6439, 7222, 7644, 7906]],
  LEU0252881500: [2015, [809, 832, 860, 886, 917, 984, 998, 1059, 1117, 1159, 1204]],
  LEU0254524600: [2015, [1158, 1188, 1224, 1246, 1309, 1356, 1390, 1465, 1527, 1582, 1645]],
  LEU0254543400: [2015, [509, 523, 544, 569, 592, 621, 644, 697, 721, 758, 790]],
  LEU0254550200: [2015, [673, 698, 718, 742, 758, 809, 826, 880, 923, 964, 1010]],
  LEU0254557400: [2015, [761, 786, 801, 824, 869, 905, 919, 965, 1001, 1042, 1101]],
  LEU0254566200: [2015, [656, 665, 692, 707, 727, 746, 774, 821, 869, 891, 924]],
};

/** series id -> year -> value. */
export type SeriesMap = Record<string, Record<number, number>>;

export const INCOME_SNAPSHOT: SeriesMap = Object.fromEntries(
  Object.entries(RAW).map(([id, [first, values]]) => [id, Object.fromEntries(values.map((v, i) => [first + i, v]))]),
);

export const INCOME_SNAPSHOT_DATE = "2026-10-08";

/** Where a person can check a series: BLS's own page (all years) and FRED's mirror. */
export function seriesUrls(id: string): { bls: string; fred: string } {
  return {
    bls: `https://data.bls.gov/timeseries/${id}`,
    fred: `https://fred.stlouisfed.org/series/${id.startsWith("LEU") ? `${id}A` : id}`,
  };
}

/** BLS's published table for one year (one URL per year, as the CE / CPS programs publish them). */
export function yearTableUrl(source: "ce-quintile" | "ce-occupation" | "cps", year: number): string {
  if (source === "cps") return year >= 2025 ? "https://www.bls.gov/cps/cpsaat39.htm" : `https://www.bls.gov/cps/aa${year}/cpsaat39.pdf`;
  const table = source === "ce-quintile" ? "cu-income-quintiles-before-taxes" : "reference-person-occupation";
  return `https://www.bls.gov/cex/tables/calendar-year/mean-item-share-average-standard-error/${table}-${year}.pdf`;
}

/** The CE annual news release (all consumer units + quintile spending), latest year. */
export const CE_RELEASE_URL = "https://www.bls.gov/news.release/cesan.nr0.htm";
