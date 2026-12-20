/**
 * `ctx.aekpuh` — the in-process host service for aekpuh port-usage data.
 *
 * The host face of the aekpuh panels (端口占用 / 设置, served at
 * `/ui/aekpuh`): the SPA and the desktop talk to the host over the REST
 * routes in `routes.ts`, which drive this service. The service wraps the
 * ctx-free `AekPuhEngine` (shared with the `aekpuh` CLI, `bin/aekpuh.mjs`)
 * and self-registers on the context as `ctx.aekpuh`, disposing with the
 * owning fiber.
 *
 * @module @cheezmil/aekpuh/service
 */

import { existsSync } from 'node:fs'
import { Service, type Context } from '@deepseek-ai/cordis'
import { aekHomePath } from '@cheezmil/coraek/home'
import {
  AekPuhEngine,
  type AekPuhSnapshotMeta,
  type AekPuhSettings,
} from './engine.js'

/**
 * The aekpuh host service. Registered as `ctx.aekpuh`.
 */
export class AekPuhService extends Service {
  readonly engine: AekPuhEngine
  /** Reserved for future host-resolved plugin config (v1: empty). */
  #config: object

  /**
   * @param ctx - the host plugin context.
   * @param config - the host-resolved plugin config (v1: empty object).
   */
  constructor(ctx: Context, config: object, engine?: AekPuhEngine) {
    // Registers itself as `ctx.aekpuh` and auto-disposes with the fiber.
    super(ctx, 'aekpuh')
    this.#config = config
    this.engine = engine ?? new AekPuhEngine()
  }

  /** The live-resolved plugin config (v1: the empty object). */
  get config(): object {
    return this.#config
  }

  // ---------- host paths ----------

  /**
   * 当前槽 skill hub 里 aekpuh skill 的绝对目录（`<activeSlot>/skill-manager/skills/aekpuh`，
   * 经 manifest dirs 表解析）。SPA 的「复制 skill 路径」卡片用它；不存在时返回 null（卡片隐藏）。
   */
  skillPath(): string | null {
    const p = aekHomePath('skill-manager', 'skills', 'aekpuh')
    return existsSync(p) ? p : null
  }

  // ---------- snapshot ----------

  /** The full port-usage view for the panel (used/banned/reserved/projects/firstFree). */
  snapshot(): AekPuhSnapshotMeta {
    return this.engine.snapshot()
  }

  // ---------- port ops ----------

  /** 改某端口的用途名称；指定 project 则改该项目的登记，否则全局查属主。 */
  renamePortPurpose(port: number, purpose: string, projectName?: string | null) {
    return this.engine.renamePortPurpose(port, purpose, projectName)
  }

  ban(port: number, reason: string) {
    return this.engine.ban(port, reason)
  }

  unban(port: number) {
    return this.engine.unban(port)
  }

  releasePorts(ports: number[]) {
    return this.engine.releasePorts(ports)
  }

  releaseProject(name: string) {
    return this.engine.releaseProject(name)
  }

  registerProject(name: string) {
    return this.engine.registerProject(name)
  }

  use(projectName: string, port: number | null, purpose: string) {
    return this.engine.use(projectName, port, purpose)
  }

  span(projectName: string, n: number, purpose?: string) {
    return this.engine.span(projectName, n, purpose)
  }

  gc(dryRun = false) {
    return this.engine.gc(dryRun)
  }

  /** 更新全局设置（start / gcDays / frontierWindow），经 normalize 校验后落盘。 */
  patchSettings(patch: Partial<AekPuhSettings>): AekPuhSettings {
    return this.engine.patchSettings(patch)
  }
}
