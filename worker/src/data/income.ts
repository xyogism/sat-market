/**
 * The BLS series behind the Bitcoin Standard calculator's income presets
 * ("Start from a typical American"), fetched yearly by src/income.ts into
 * the `bls_annual` table (db/migrations/archive/003_income.sql).
 *
 * Must match what the web reads: web/src/lib/standard/income/presets.ts
 * (ALL_PRESET_SERIES) on top of its committed snapshot (snapshot.ts, which
 * documents every id). Adding a series here without a preset that reads it
 * just stores numbers nobody shows.
 *
 *   Consumer Expenditure Surveys (CE), yearly means per consumer unit:
 *     CXU<item>LB<group>M with
 *       item  INCAFTTX income after taxes, INCBEFTX income before taxes,
 *             TOTALEXP total expenditures, INSPENSN personal insurance and pensions
 *       group 0101 all consumer units, 0102..0106 income quintiles (lowest..highest),
 *             1202..1208 occupation of the reference person
 *   Current Population Survey (CPS): median usual weekly earnings of
 *   full-time wage and salary workers, all and by major occupation group.
 *   These are quarterly series; the yearly value is the annual average (period Q05).
 */
export const CE_ITEMS = ["INCAFTTX", "INCBEFTX", "TOTALEXP", "INSPENSN"] as const;
export const CE_GROUPS = ["0101", "0102", "0103", "0104", "0105", "0106", "1202", "1203", "1204", "1205", "1206", "1207", "1208"] as const;
export const CPS_SERIES = [
  "LEU0252881500", // all
  "LEU0254524600", // management, professional, and related
  "LEU0254543400", // service
  "LEU0254550200", // sales and office
  "LEU0254557400", // natural resources, construction, and maintenance
  "LEU0254566200", // production, transportation, and material moving
] as const;

export const INCOME_SERIES: string[] = [
  ...CE_ITEMS.flatMap((item) => CE_GROUPS.map((g) => `CXU${item}LB${g}M`)),
  ...CPS_SERIES,
];

/** The presets start in 2015 (the calculator's BTC history starts mid-2015). */
export const INCOME_FIRST_YEAR = 2015;
