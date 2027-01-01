// Clerk's errors as its script hands them to a page, made from an answer of its API by Clerk's own code.
import { ClerkAPIResponseError, parseError } from '@clerk/shared/error';

interface Answer {
  status: number;
  body: { errors: { code: string; message: string; long_message?: string; meta?: { identifiers?: string[] } }[] };
}

/** The answer as Clerk puts it on a sign-in's first factor. */
export const firstFactorError = (answer: Answer) => parseError(answer.body.errors[0]!);

/** A recorded sign-in as Clerk's script holds it, its first factor's error made by Clerk's own code. */
export const signInFrom = ({ sign_in }: { sign_in: { status: string; identifier: string | null; first_factor_verification: { status: string; error: Answer['body']['errors'][number] } } }) => ({
  status: sign_in.status,
  identifier: sign_in.identifier,
  firstFactorVerification: { status: sign_in.first_factor_verification.status, error: parseError(sign_in.first_factor_verification.error) },
});

/** The answer as a call to Clerk throws it. */
export const thrownError = (answer: Answer) => new ClerkAPIResponseError(answer.body.errors[0]!.message, { data: answer.body.errors, status: answer.status });
