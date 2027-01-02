/**
 * The slim host-preferences bridge for the aek-quick-prompt SPA (read-only).
 *
 * The SPA runs inside the host console (webui iframe / desktop); the
 * preferences it touches (the console locale) live in the HOST
 * preferences store (`/api/aek/preferences`), shared with the console —
 * the SPA keeps NO localStorage copy. This is the smallest mirror of the
 * host's PrefProvider contract (apps/aek-web/src/preferences.tsx) the panel
 * needs: a mount-time GET seed + the `oneOf` parser, no writes.
 *
 * @module @cheezmil/aek-quick-prompt/web/src/preferences
 */
import { useEffect, useRef, useState } from 'react'

/** The host route serving the preferences store. */
const PREFS_API = '/api/aek/preferences'
