// nexxo-fp: c14b4ae7
// Step-up: a fresh passkey assertion bound to ONE subject (a payment_request id) and ONE user,
// with user verification required (biometric / PIN), used to approve out-of-policy payments.
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import {
  CHALLENGE_TTL_MIN, challengeOf, consumeChallenge, findPasskey, isUuid, passkeysOf,
  rpContext, storeChallenge, toCredential, touchPasskey, type RpContext,
} from "./webauthn";

/** Note: a user with no passkeys gets options with an empty allow-list and can never pass verifyStepUp. */
export async function stepUpOptions(userId: string, subjectId: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return stepUpOptionsFor(await rpContext(), userId, subjectId);
}

export async function verifyStepUp(userId: string, subjectId: string, response: AuthenticationResponseJSON): Promise<boolean> {
  return verifyStepUpFor(await rpContext(), userId, subjectId, response);
}

export async function stepUpOptionsFor(rp: RpContext, userId: string, subjectId: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
  if (!isUuid(userId) || !isUuid(subjectId)) throw new Error("stepUpOptions: userId and subjectId must be uuids");
  const keys = await passkeysOf(userId);
  const opts = await generateAuthenticationOptions({
    rpID: rp.rpID,
    allowCredentials: keys.map((k) => ({ id: k.id, transports: k.transports })),
    userVerification: "required",
    timeout: CHALLENGE_TTL_MIN * 60_000,
  });
  await storeChallenge({ challenge: opts.challenge, purpose: "approve", userId, subjectId });
  return opts;
}

export async function verifyStepUpFor(rp: RpContext, userId: string, subjectId: string, response: AuthenticationResponseJSON): Promise<boolean> {
  if (!isUuid(userId) || !isUuid(subjectId) || !response || typeof response !== "object") return false;
  const challenge = challengeOf(response);
  if (!(await consumeChallenge(challenge, "approve", { userId, subjectId }))) return false;
  const pk = await findPasskey(response.id);
  if (!pk || pk.user_id !== userId) return false;
  try {
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      credential: toCredential(pk),
      requireUserVerification: true,
    });
    if (!v.verified || !v.authenticationInfo.userVerified) return false;
    await touchPasskey(pk.id, v.authenticationInfo.newCounter);
    return true;
  } catch {
    return false;
  }
}
