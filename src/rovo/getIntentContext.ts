// Placeholder Rovo action. Task 10.1 replaces it with the real context action.
// Rovo actions receive the model-extracted inputs in `payload` and the invoking user in `context`.
// Inputs are not trustworthy, so the real implementation must read the user from `context`.
export async function handler(payload: { epicKey?: string }): Promise<{ status: string; epicKey: string | null }> {
  return { status: 'not_implemented', epicKey: payload.epicKey ?? null };
}
