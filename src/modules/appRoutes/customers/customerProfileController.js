// "My account" for shop customers: mounted at {BASEPATH}/app/profile
//   GET /app/profile                                  the signed-in customer's details
//   PUT /app/profile  { firstName, lastName, phone }  update them (email is the sign-in name: not editable here)
import { Op } from "sequelize";
import { sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { toPublicCustomer } from "../appAuth/customerAuthHelpers.js";
import Customer from "./customerModel.js";

const profileBody = (customer) => ({
  user: toPublicCustomer(customer),
  memberSince: customer.createdAt,
  lockedNote: "Your email is your sign-in name and can't be changed here.",
});

export const getCustomerProfile = async (req, reply) =>
  sendSuccess(reply, "Profile loaded", profileBody(await Customer.findByPk(req.user.id)));

export const updateCustomerProfile = async (req, reply) => {
  const customer = await Customer.findByPk(req.user.id);
  const data = {
    firstName: req.body.firstName.trim(),
    lastName: req.body.lastName?.trim() || null,
    phone: req.body.phone?.trim() || null,
  };

  const fields = {};
  if (!data.firstName) fields.firstName = "First name is required";
  if (data.phone && (await Customer.findOne({ where: { phone: data.phone, id: { [Op.ne]: customer.id } } }))) {
    fields.phone = "Another account already uses this phone number";
  }
  if (Object.keys(fields).length) return sendFailure(reply, fields.phone ? 409 : 400, Object.values(fields)[0], { fields });

  await customer.update(data);
  return sendSuccess(reply, "Your details were saved", profileBody(customer));
};
