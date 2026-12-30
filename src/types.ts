/** One row of any collection in data/model.json. */
export type Value = string | number | boolean | Move[] | Record<string, number>;
export type Row = { [k: string]: Value | undefined };
export interface Move { p: string; from: number; to: number }
/** The whole data file: collection name to rows. */
export type Model = Record<string, Row[]>;
/** A figure with the day it belongs to. */
export type Dated = [day: string, value: number];
/** A US release: its period, the figure, and either the earlier figure or the change on the month. */
export type Fig = [day: string, now: number, was: number];
export type Series = Record<string, number>;
export interface LogEvent { id: string; date: string; kind: string; title: string; note: string; moves: Move[] }
export interface Headline { title: string; url: string; src: string; tag: string; at: string }
/** What the half-hourly run remembers between runs, published as live.json. */
export interface Live {
  past: Record<string, Series>; figs: Record<string, Fig>; looked: string; hist: Dated[];
  values: Record<string, Dated>; held: Record<string, Dated>; log: LogEvent[]; headlines: Headline[];
}
