/**
 * Glue between the calculator form and the engine: build the synthetic
 * schedule from the user's numbers, then simulate it.
 */
import type { Day } from "./days";
import { simulate } from "./engine";
import { type ModelRun, type ModelScenario, type ModelSettings, type RunOptions, runModel } from "./model";
import type { PriceLookup } from "./prices";
import { buildSchedule } from "./schedule";
import type { PayFrequency, SimulationResult } from "./types";

export interface CalculatorInputs {
  switchDay: Day;
  frequency: PayFrequency;
  /** Yearly take-home (after-tax) income, USD. */
  yearlyIncomeUsd: number;
  /** Optional per-calendar-year income, e.g. { 2023: 90000 }. */
  incomeByYear?: Record<number, number>;
  monthlyExpensesUsd: number;
  /**
   * Saving rate (fraction of take-home income): when set, each month's
   * expenses are that calendar year's income / 12 x (1 - savingRate) instead
   * of monthlyExpensesUsd. null / absent = fixed monthly expenses.
   */
  savingRate?: number | null;
  /** Cash on hand at the switch, USD. Everything above cashBufferUsd is converted to BTC that day. */
  startCashUsd: number;
  /** Cash kept in dollars at the switch and spent before BTC (one-time), USD. */
  cashBufferUsd: number;
  /** BTC held at the switch. */
  startBtc: number;
  /** Cost basis of startBtc in USD per BTC; null = BTC's close on the switch date. */
  startBtcCostPerBtc: number | null;
}

/** Simulate from the switch date to the newest BTC close we have (no taxes, FIFO, no projection). */
export function runCalculator(inputs: CalculatorInputs, prices: PriceLookup): SimulationResult {
  const endDay = prices.lastDay;
  const events = buildSchedule({
    switchDay: inputs.switchDay,
    endDay,
    frequency: inputs.frequency,
    yearlyIncomeUsd: inputs.yearlyIncomeUsd,
    incomeByYear: inputs.incomeByYear,
    monthlyExpensesUsd: inputs.monthlyExpensesUsd,
    savingRate: inputs.savingRate,
  });
  return simulate(
    {
      startDay: inputs.switchDay,
      endDay,
      events,
      startCashUsd: inputs.startCashUsd,
      cashBufferUsd: inputs.cashBufferUsd,
      startBtc: inputs.startBtc,
      startBtcCostPerBtc: inputs.startBtcCostPerBtc ?? prices.closeOn(inputs.switchDay),
    },
    prices,
  );
}

/** The estimates form as a model scenario (the synthetic pay schedule). */
export function estimateScenario(inputs: CalculatorInputs): ModelScenario {
  return {
    startDay: inputs.switchDay,
    startCashUsd: inputs.startCashUsd,
    cashBufferUsd: inputs.cashBufferUsd,
    startBtc: inputs.startBtc,
    startBtcCostPerBtc: inputs.startBtcCostPerBtc,
    buildEvents: (endDay, growth) =>
      buildSchedule({
        switchDay: inputs.switchDay,
        endDay,
        frequency: inputs.frequency,
        yearlyIncomeUsd: inputs.yearlyIncomeUsd,
        incomeByYear: inputs.incomeByYear,
        monthlyExpensesUsd: inputs.monthlyExpensesUsd,
        savingRate: inputs.savingRate,
        growth: growth ?? undefined,
      }),
  };
}

/** The full model (taxes, lot method, projection) for the estimates form. */
export function runEstimateModel(inputs: CalculatorInputs, settings: ModelSettings, prices: PriceLookup, options?: RunOptions): ModelRun {
  return runModel(estimateScenario(inputs), settings, prices, options);
}
