// Shop customer's own account: mounted at {BASEPATH}/app/profile (customer access token)
import { updateProfileSchema } from "../../admin/profile/profileSchema.js";
import { getCustomerProfile, updateCustomerProfile } from "./customerProfileController.js";

const customerProfileRoutes = (fastify, options, done) => {
  fastify.get("/", getCustomerProfile);
  fastify.put("/", { schema: updateProfileSchema }, updateCustomerProfile);
  done();
};

export default customerProfileRoutes;
