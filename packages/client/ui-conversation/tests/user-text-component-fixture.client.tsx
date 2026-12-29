/** Production UserText assembly for component units that supply their own outer Slot seats. */
import { Context } from '@deepseek-ai/cordis'
import { createElement, type ComponentProps, type ReactNode } from 'react'
import { onTestFinished } from 'vitest'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import type { UserTextInput, UserTextNodeOwnerProps } from '../src/client/contract/slots.ts'
import type { UserTextNode } from '../src/client/contract/user-text.ts'
import { UserTextRegistry } from '../src/client/conversation/user-text-registry.ts'
import { UserText, PlainUserText, SessionReference } from '../src/client/user-text/UserText.tsx'
import { sessionReferenceRule } from '../src/client/user-text/session-reference-rule.ts'
import { collapseWhitespaceRule, trimWhitespaceRule } from '../src/client/user-text/whitespace-rules.ts'

/** Actions supplied by the unit's business-injection fixture, not by UserText owner data. */
interface UserTextFixtureActions {
  openFile?: (path: string) => void
  openSkill?: (name: string) => void
}

type UserTextProps = ComponentProps<typeof UserText>

/**
 * Bind the production evaluator and node components without replacing matching or display behavior.
 * Integration tests install the actual Slot registrations separately.
 * @param _actions - reference operations owned by the surrounding test fixture.
 *                   Kept for call-site signature compatibility; the console's
 *                   user-text surface no longer renders file/folder/skill
 *                   reference nodes, so no operation is consumed here.
 * @returns renderer accepting the production Factory's input fields.
 */
export function createUserTextFixture(_actions: UserTextFixtureActions = {}): (input: UserTextInput) => ReactNode {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  const registry = new UserTextRegistry(ctx)
  for (const rule of [
    sessionReferenceRule, collapseWhitespaceRule, trimWhitespaceRule,
  ]) registry.register(rule)
  const useUserTextRevision = bindSnapshotSelector({
    getSnapshot: () => registry.getSnapshot(),
    subscribe: listener => registry.subscribe(listener),
  })
  const createUserTextEvaluator = () => registry.createEvaluator()
  const reportTransformFailure = (error: unknown): never => { throw error }
  const renderSlot: UserTextProps['renderSlot'] = (name: string, input: object, options?: { fallback?: ReactNode }) => {
    if (name !== 'conversation.user.text.node') throw new Error(`Unexpected UserText Slot: ${name}`)
    const owner = input as UserTextNodeOwnerProps & { node: UserTextNode }
    switch (owner.node.id) {
      // The production components only read these owner seats in these units.
      case 'text': return createElement(PlainUserText, owner as ComponentProps<typeof PlainUserText>)
      case 'session': return createElement(SessionReference, owner as ComponentProps<typeof SessionReference>)
      default: return options?.fallback ?? null
    }
  }
  return input => createElement(UserText, {
    ...input, useUserTextRevision, createUserTextEvaluator, reportTransformFailure, renderSlot,
  } as UserTextProps)
}
