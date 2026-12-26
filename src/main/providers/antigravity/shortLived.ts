/** The `agy` processes started for one answer, which no chat and no terminal holds. */
import { ProgramRuns } from '../program/programRuns'
import { antigravityDialect } from './dialect'

export class ShortLivedAgy extends ProgramRuns {
  constructor() { super('agy', antigravityDialect.env) }
}
