/** Launcher-owned profile locations and composition inputs. */
import { join } from 'node:path';
import { loadProfileDirectory, PROFILE_PATCH_FILENAME } from "./profile.js";
import { loadOptionalPatches } from "./index.js";
/** Read the selected bundles' patches, which apply before the profile patch file.
 * @param binName Diagnostic prefix for malformed or missing configuration.
 * @param context Data supplied by the profile launcher.
 * @param initialProfile Already loaded startup profile; omitted reads the current files.
 * @returns Bundle patches in application order.
 */
export function readBundlePatches(binName, context, initialProfile) {
    const profile = initialProfile ?? loadProfileDirectory(binName, context.dir, context.installAnchor, { userLayer: false });
    return profile.layers.flatMap(layer => layer.patches);
}
/** Read current bundle and user layers with the launch-time overlays.
 * @param binName Diagnostic prefix for malformed or missing configuration.
 * @param context Data supplied by the profile launcher.
 * @param initialProfile Already loaded startup profile; omitted reads the current files.
 * @returns Detached ordered patches; this function does not update the Loader.
 */
export function readProfilePatches(binName, context, initialProfile) {
    const patches = structuredClone([
        ...readBundlePatches(binName, context, initialProfile),
        ...(initialProfile?.patches ?? loadOptionalPatches(binName, context.patchPath) ?? []),
        ...(loadOptionalPatches(binName, join(context.home, PROFILE_PATCH_FILENAME)) ?? []),
        ...context.overlays,
    ]);
    return patches;
}
//# sourceMappingURL=profile-context.js.map