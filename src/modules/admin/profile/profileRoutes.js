// "My profile": mounted at  {BASEPATH}/admin/profile  (customers: appRoutes/customers/customerProfileRoutes.js)
// Any signed-in user, no permission needed: everyone may see and edit their OWN profile.
import { getProfile, updateProfile } from "./profileController.js";
import { updateProfileSchema } from "./profileSchema.js";

const profileRoutes = (fastify, options, done) => {
  fastify.get("/", getProfile);
  fastify.put("/", { schema: updateProfileSchema }, updateProfile);

  done();
};

export default profileRoutes;
