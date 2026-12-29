// The rules of a model list's value, for the server's writes, the config file and the form alike: which values are
// refused, and the changes the form makes. Pure.

import { MAX_MODELS, MAX_ROLES, type ModelEntry, type RoleModels } from "./contract.ts";

/** Why a value is refused. */
export type ListProblem =
	| { readonly kind: "duplicate"; readonly model: string }
	| { readonly kind: "full"; readonly max: number }
	| { readonly kind: "roles-full"; readonly max: number }
	| { readonly kind: "role"; readonly role: string };

/** A role's name: a role file's name without its ending. */
const ROLE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Whether `role` can name a role. */
export function isRoleName(role: string): boolean {
	return ROLE.test(role);
}

/** What is wrong with `models`: too many, or one model of one provider twice. */
export function modelsProblem(models: readonly ModelEntry[]): ListProblem | undefined {
	if (models.length > MAX_MODELS) return { kind: "full", max: MAX_MODELS };
	const seen = new Set<string>();
	for (const { provider, model } of models) {
		const key = JSON.stringify([provider.toLowerCase(), model]);
		if (seen.has(key)) return { kind: "duplicate", model };
		seen.add(key);
	}
	return undefined;
}

/** What is wrong with `roles`: too many, or a name no role file can have. */
export function rolesProblem(roles: RoleModels): ListProblem | undefined {
	const names = Object.keys(roles);
	if (names.length > MAX_ROLES) return { kind: "roles-full", max: MAX_ROLES };
	const role = names.find((name) => !isRoleName(name));
	return role === undefined ? undefined : { kind: "role", role };
}

/** `models` with the entry at `from` moved to `to`; unchanged when either is outside the list. */
export function moved(models: readonly ModelEntry[], from: number, to: number): ModelEntry[] {
	const next = [...models];
	if (from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
	next.splice(to, 0, ...next.splice(from, 1));
	return next;
}

/** `roles` without `role`. */
export function withoutRole(roles: RoleModels, role: string): RoleModels {
	return Object.fromEntries(Object.entries(roles).filter(([name]) => name !== role));
}
