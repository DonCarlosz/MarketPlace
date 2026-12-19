import mongoose from 'mongoose';

const routeSchema = new mongoose.Schema(
  {
    fromState: { type: String, trim: true, maxlength: 60, default: '' },
    fromCity: { type: String, trim: true, maxlength: 80, default: '' },
    toState: { type: String, trim: true, maxlength: 60, default: '' },
    toCity: { type: String, trim: true, maxlength: 80, default: '' },
    eta: { type: String, trim: true, maxlength: 60, default: '' },
    priceHint: { type: String, trim: true, maxlength: 80, default: '' },
  },
  { _id: false }
);

const logisticsPartnerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Logistics agent or company name is required'],
      trim: true,
      maxlength: [100, 'Name cannot exceed 100 characters'],
    },
    contactPerson: {
      type: String,
      trim: true,
      maxlength: [80, 'Contact person cannot exceed 80 characters'],
      default: '',
    },
    avatar: {
      type: String,
      trim: true,
      default: '',
    },
    bio: {
      type: String,
      trim: true,
      maxlength: [500, 'Bio cannot exceed 500 characters'],
      default: '',
    },
    badgeLabel: {
      type: String,
      trim: true,
      maxlength: [40, 'Badge label cannot exceed 40 characters'],
      default: 'oBuy Vetted',
    },

    // Direct contact channels — primary Call first, optional secondary/WhatsApp/address
    contacts: {
      phone: {
        type: String,
        required: [true, 'Primary phone number is required'],
        trim: true,
        maxlength: [30, 'Phone number cannot exceed 30 characters'],
      },
      secondaryPhone: {
        type: String,
        trim: true,
        maxlength: [30, 'Secondary phone cannot exceed 30 characters'],
        default: '',
      },
      whatsapp: {
        type: String,
        trim: true,
        maxlength: [30, 'WhatsApp number cannot exceed 30 characters'],
        default: '',
      },
      email: {
        type: String,
        trim: true,
        lowercase: true,
        maxlength: [120, 'Email cannot exceed 120 characters'],
        default: '',
      },
      website: {
        type: String,
        trim: true,
        maxlength: [200, 'Website cannot exceed 200 characters'],
        default: '',
      },
      instagram: {
        type: String,
        trim: true,
        maxlength: [80, 'Instagram handle cannot exceed 80 characters'],
        default: '',
      },
      officeAddress: {
        type: String,
        trim: true,
        maxlength: [200, 'Office or park address cannot exceed 200 characters'],
        default: '',
      },
    },

    // Geographic coverage & inter-state travel corridors
    serviceScope: {
      type: String,
      enum: ['local', 'interstate', 'both'],
      default: 'local',
      index: true,
    },
    baseState: {
      type: String,
      required: [true, 'Base state is required'],
      trim: true,
      maxlength: 60,
      index: true,
    },
    baseLga: {
      type: String,
      trim: true,
      maxlength: 80,
      default: '',
    },
    baseCity: {
      type: String,
      trim: true,
      maxlength: 80,
      default: '',
    },
    coverageAreas: {
      type: [String],
      default: [],
    },
    travelStates: {
      type: [String],
      default: [],
      index: true,
    },
    nationwide: {
      type: Boolean,
      default: false,
      index: true,
    },
    routes: {
      type: [routeSchema],
      default: [],
    },

    // Fleet & operational capabilities
    vehicleTypes: {
      type: [String],
      enum: ['bike', 'car', 'van', 'bus-waybill', 'truck'],
      default: ['bike'],
    },
    cargoTags: {
      type: [String],
      default: [],
    },
    priceGuide: {
      type: String,
      trim: true,
      maxlength: [160, 'Price guide cannot exceed 160 characters'],
      default: '',
    },
    workingHours: {
      type: String,
      trim: true,
      maxlength: [120, 'Working hours cannot exceed 120 characters'],
      default: '',
    },
    paymentMethods: {
      type: [String],
      default: [],
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [500, 'Public notes cannot exceed 500 characters'],
      default: '',
    },

    // Admin controls & analytics
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    priority: {
      type: Number,
      default: 0,
    },
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: Date.now,
    },
    // Private admin-only notes — NEVER returned by public /api/logistics routes
    internalNotes: {
      type: String,
      trim: true,
      maxlength: [1000, 'Internal notes cannot exceed 1000 characters'],
      default: '',
      select: false,
    },
    contactClicks: {
      type: Number,
      default: 0,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

logisticsPartnerSchema.index({ isActive: 1, baseState: 1, isFeatured: -1, priority: -1 });
logisticsPartnerSchema.index({ isActive: 1, travelStates: 1, isFeatured: -1, priority: -1 });
logisticsPartnerSchema.index({ isActive: 1, serviceScope: 1, nationwide: 1 });

const LogisticsPartner = mongoose.model('LogisticsPartner', logisticsPartnerSchema);
export default LogisticsPartner;
