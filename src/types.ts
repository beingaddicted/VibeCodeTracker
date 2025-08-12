/**
 * Shared types for the CopilotTracker extension
 */

/**
 * Represents ownership information for a line of code
 */
export interface LineOwnership {
    /** Who owns this line: 'manual' for user-typed, 'ai' for AI-generated */
    owner: 'manual' | 'ai';
    /** Timestamp when this line was last modified */
    lastModified: number;
    /** Session ID when this line was created/modified */
    sessionId: string;
}