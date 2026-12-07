import { sendSuccess } from "../../utils/commonUtil.js";

export const ping = async (req, reply) => sendSuccess(reply, "pong", { time: new Date().toISOString() });
