const mongoose = require('mongoose');

// One private counter per game and year. No individual launches or match data.
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  year: { type: Number, required: true },
  name: { type: String, required: true },
  totalSeconds: Number
}, { versionKey: false });
schema.index({ user: 1, year: 1, name: 1 }, { unique: true });
module.exports = mongoose.model('AnnualGame', schema);
