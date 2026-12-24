import { requireUser } from "@/lib/auth";
import { route } from "@/lib/http";
import { mePayload } from "@/lib/views";

export const GET = route(async () => Response.json(await mePayload(await requireUser())));
