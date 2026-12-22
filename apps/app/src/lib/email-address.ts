import { regexes } from "zod/v4/core";

export const isEmailAddress = (email: string) => {
	const address = email.trim().toLowerCase();
	return address.length <= 254 && regexes.email.test(address);
};
