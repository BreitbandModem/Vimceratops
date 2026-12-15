import type { LiveSiteProfile } from "./profile"
import { jiraProfile } from "./jira"
import { notionProfile } from "./notion"

export const LIVE_SITES: Record<string, LiveSiteProfile> = {
    jira: jiraProfile,
    notion: notionProfile,
}

export function liveSite(id: string): LiveSiteProfile {
    const profile = LIVE_SITES[id]
    if (!profile) {
        throw new Error(
            `Unknown live site ${JSON.stringify(id)}. Known sites: ${
                Object.keys(LIVE_SITES).join(", ")
            }`,
        )
    }
    return profile
}
