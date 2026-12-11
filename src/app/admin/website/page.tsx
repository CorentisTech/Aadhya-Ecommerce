"use client";

import React, { useState, useEffect } from 'react';
import { Globe, Save, Check, Plus, Trash2, Tag, Image as ImageIcon, ShieldCheck } from 'lucide-react';
import { RichTextEditor } from '@/components/ui/RichTextEditor';

export default function WebsiteCMSPage() {
  const [activeSite, setActiveSite] = useState<'fashion' | 'coins'>('fashion');
  const [activeTab, setActiveTab] = useState<'branding' | 'policies' | 'banners' | 'offers' | 'strips'>('branding');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Settings
  const [brandName, setBrandName] = useState('AADHYA');
  const [logoUrl, setLogoUrl] = useState('');
  const [contactEmail, setContactEmail] = useState('support@aadhya.co');
  const [contactPhone, setContactPhone] = useState('+91 98765 43210');
  const [contactAddress, setContactAddress] = useState('123 Heritage Boulevard, Luxury Avenue, Mumbai, India');
  const [privacyPolicy, setPrivacyPolicy] = useState('');
  const [refundPolicy, setRefundPolicy] = useState('');
  const [termsConditions, setTermsConditions] = useState('');
  const [shippingPolicy, setShippingPolicy] = useState('');
  const [socialInstagram, setSocialInstagram] = useState('https://instagram.com/aadhya');
  const [socialFacebook, setSocialFacebook] = useState('https://facebook.com/aadhya');
  const [socialYoutube, setSocialYoutube] = useState('https://youtube.com/aadhya');

  // Banners & Offers Lists
  const [banners, setBanners] = useState<any[]>([]);
  const [offers, setOffers] = useState<any[]>([]);
  
  // Strips
  const [strips, setStrips] = useState<any[]>([]);

  // Banner Modal
  const [showBannerModal, setShowBannerModal] = useState(false);
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerImage, setBannerImage] = useState('');
  const [bannerCtaText, setBannerCtaText] = useState('EXPLORE NOW');
  const [bannerCtaLink, setBannerCtaLink] = useState('/catalog');
  const [bannerDepartment, setBannerDepartment] = useState('global');

  // Offer Modal
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [offerTitle, setOfferTitle] = useState('');
  const [offerCode, setOfferCode] = useState('');
  const [offerDiscount, setOfferDiscount] = useState<number>(10);

  // Strip Modal
  const [showStripModal, setShowStripModal] = useState(false);
  const [stripId, setStripId] = useState<string | null>(null);
  const [stripType, setStripType] = useState<'offer' | 'marquee'>('offer');
  const [stripTextContent, setStripTextContent] = useState('');
  const [stripBgColor, setStripBgColor] = useState('#000000');
  const [stripTextColor, setStripTextColor] = useState('#FFFFFF');
  const [stripIsActive, setStripIsActive] = useState(true);
  const [stripSortOrder, setStripSortOrder] = useState<number>(0);

  const fetchSettings = async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/admin/website?site=${activeSite}`);
      const data = await res.json();
      if (data.success && data.settings) {
        const s = data.settings;
        setBrandName(s.brand_name || 'AADHYA');
        setLogoUrl(s.logo_url || '');
        setContactEmail(s.contact_email || '');
        setContactPhone(s.contact_phone || '');
        setContactAddress(s.contact_address || '');
        setPrivacyPolicy(s.privacy_policy || '');
        setRefundPolicy(s.refund_policy || '');
        setTermsConditions(s.terms_conditions || '');
        setShippingPolicy(s.shipping_policy || '');

        if (s.social_links) {
          setSocialInstagram(s.social_links.instagram || '');
          setSocialFacebook(s.social_links.facebook || '');
          setSocialYoutube(s.social_links.youtube || '');
        }
      }

      // Fetch banners, offers
      const bRes = await fetch('/api/admin/banners');
      const bData = await bRes.json();
      if (bData.success) setBanners(bData.banners || []);

      const oRes = await fetch('/api/admin/offers');
      const oData = await oRes.json();
      if (oData.success) setOffers(oData.offers || []);
      
      if (activeSite === 'fashion') {
        const sRes = await fetch('/api/admin/strips?department=fashion');
        const sData = await sRes.json();
        if (sData.success) setStrips(sData.strips || []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettings();
    if (activeSite !== 'fashion' && activeTab === 'strips') {
      setActiveTab('branding');
    }
  }, [activeSite]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedSuccess(false);
    setSaveError(null);

    try {
      const res = await fetch(`/api/admin/website?site=${activeSite}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brand_name: brandName,
          logo_url: logoUrl,
          contact_email: contactEmail,
          contact_phone: contactPhone,
          contact_address: contactAddress,
          privacy_policy: privacyPolicy,
          refund_policy: refundPolicy,
          terms_conditions: termsConditions,
          shipping_policy: shippingPolicy,
          social_links: {
            instagram: socialInstagram,
            facebook: socialFacebook,
            youtube: socialYoutube
          }
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSavedSuccess(true);
        setTimeout(() => setSavedSuccess(false), 3000);
      } else {
        setSaveError(data.error || 'Failed to save website configuration.');
      }
    } catch (err: any) {
      console.error(err);
      setSaveError(err?.message || 'Network error while saving website configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/admin/banners', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: bannerTitle,
          image_url: bannerImage,
          cta_text: bannerCtaText,
          cta_link: bannerCtaLink,
          department: bannerDepartment
        })
      });
      const data = await res.json();
      if (data.success) {
        setShowBannerModal(false);
        setBannerTitle('');
        setBannerImage('');
        fetchSettings();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteBanner = async (id: string) => {
    if (!confirm('Delete this banner?')) return;
    try {
      await fetch(`/api/admin/banners?id=${id}`, { method: 'DELETE' });
      fetchSettings();
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreateOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/admin/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: offerTitle,
          code: offerCode,
          discount_percentage: Number(offerDiscount)
        })
      });
      const data = await res.json();
      if (data.success) {
        setShowOfferModal(false);
        setOfferTitle('');
        setOfferCode('');
        fetchSettings();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteOffer = async (id: string) => {
    if (!confirm('Delete this promo offer?')) return;
    try {
      await fetch(`/api/admin/offers?id=${id}`, { method: 'DELETE' });
      fetchSettings();
    } catch (err) {
      console.error(err);
    }
  };

  const openNewStripModal = () => {
    setStripId(null);
    setStripType('offer');
    setStripTextContent('');
    setStripBgColor('#000000');
    setStripTextColor('#FFFFFF');
    setStripIsActive(true);
    setStripSortOrder(0);
    setShowStripModal(true);
  };

  const handleEditStrip = (strip: any) => {
    setStripId(strip.id || strip._id);
    setStripType(strip.strip_type);
    setStripTextContent(Array.isArray(strip.text_content) ? strip.text_content.join('\n') : (typeof strip.text_content === 'string' ? strip.text_content : ''));
    setStripBgColor(strip.bg_color || '#000000');
    setStripTextColor(strip.text_color || '#FFFFFF');
    setStripIsActive(strip.is_active ?? true);
    setStripSortOrder(strip.sort_order || 0);
    setShowStripModal(true);
  };

  const handleSaveStrip = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const method = stripId ? 'PUT' : 'POST';
      const text_content_array = stripTextContent.split('\n').map(s => s.trim()).filter(Boolean);
      
      const payload: any = {
        department: 'fashion',
        strip_type: stripType,
        text_content: text_content_array,
        bg_color: stripBgColor,
        text_color: stripTextColor,
        is_active: stripIsActive,
        sort_order: stripSortOrder
      };
      
      if (stripId) {
        payload.id = stripId;
      }

      const res = await fetch('/api/admin/strips', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.success) {
        setShowStripModal(false);
        fetchSettings();
      }
    } catch (err) {
      console.error(err);
    }
  };

  if (loading) {
    return <div className="p-12 text-center text-xs font-bold text-gray-400">Loading website configuration...</div>;
  }

  const tabs = [
    { id: 'branding', label: 'Brand & Contact' },
    { id: 'policies', label: 'Store Policies' },
    { id: 'banners', label: `Banners (${banners.length})` },
    { id: 'offers', label: `Offers & Codes (${offers.length})` },
  ];

  if (activeSite === 'fashion') {
    tabs.push({ id: 'strips', label: `Website Strips (${strips.length})` });
  }

  return (
    <div className="space-y-8 text-left pb-16 max-w-5xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-black text-gray-900 tracking-tight">Website Configuration (CMS)</h1>
        <p className="text-xs font-semibold text-gray-500">
          Manage brand identity, contact information, legal policies, promotional banners and coupon codes
        </p>
      </div>

      {/* Site Selector */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mr-2">Site:</span>
        {[
          { id: 'fashion' as const, label: 'Fashion' },
          { id: 'coins' as const, label: 'Coins & Notes' },
        ].map((s) => (
          <button
            key={s.id}
            onClick={() => setActiveSite(s.id)}
            className={`px-4 py-2 text-[11px] font-extrabold tracking-wider uppercase rounded-xl border transition-all ${
              activeSite === s.id
                ? 'bg-[#181818] text-white border-[#181818] shadow-md'
                : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Save Error Banner */}
      {saveError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
          {saveError}
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center space-x-2 bg-white p-1 rounded-2xl border border-gray-200 text-xs font-bold text-gray-600">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id as any)}
            className={`px-4 py-2 rounded-xl transition-all ${
              activeTab === t.id ? 'bg-[#cca05b] text-[#15171c] shadow' : 'hover:text-black'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. BRANDING & CONTACT FORM */}
      {activeTab === 'branding' && (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6 sm:p-8 space-y-6">
            <h2 className="text-base font-black text-gray-900">Brand Identity & Direct Contact</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-gray-600 uppercase">Brand Name</label>
                <input
                  type="text"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 px-4 py-2.5 rounded-xl text-xs font-bold text-gray-900"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-gray-600 uppercase">Logo Image URL</label>
                <input
                  type="url"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="https://.../logo.png"
                  className="w-full bg-gray-50 border border-gray-200 px-4 py-2.5 rounded-xl text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-gray-600 uppercase">Support Email</label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 px-4 py-2.5 rounded-xl text-xs font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-gray-600 uppercase">Support Phone</label>
                <input
                  type="text"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 px-4 py-2.5 rounded-xl text-xs font-bold"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-bold text-gray-600 uppercase">Storefront Physical Address</label>
              <textarea
                rows={2}
                value={contactAddress}
                onChange={(e) => setContactAddress(e.target.value)}
                className="w-full bg-gray-50 border border-gray-200 p-3 rounded-xl text-xs font-medium"
              />
            </div>

            {/* Social Links */}
            <div className="pt-4 border-t border-gray-100 space-y-4">
              <h3 className="text-xs font-extrabold uppercase text-gray-400">Social Media Channels</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-gray-600 uppercase">Instagram</label>
                  <input
                    type="url"
                    value={socialInstagram}
                    onChange={(e) => setSocialInstagram(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-gray-600 uppercase">Facebook</label>
                  <input
                    type="url"
                    value={socialFacebook}
                    onChange={(e) => setSocialFacebook(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-gray-600 uppercase">YouTube</label>
                  <input
                    type="url"
                    value={socialYoutube}
                    onChange={(e) => setSocialYoutube(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center space-x-2 px-8 py-3 bg-[#cca05b] text-[#15171c] font-black text-xs rounded-2xl shadow hover:bg-[#d8ae69] transition-all disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : savedSuccess ? 'Saved to Website!' : 'Save Brand Settings'}</span>
            </button>
          </div>
        </form>
      )}

      {/* 2. POLICIES FORM */}
      {activeTab === 'policies' && (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          <div className="bg-white rounded-3xl border border-gray-100 shadow-sm p-6 sm:p-8 space-y-6">
            <h2 className="text-base font-black text-gray-900">Legal Policies & Buyer Protections</h2>

            <div className="space-y-6">
              <RichTextEditor
                label="Privacy Policy"
                value={privacyPolicy}
                onChange={setPrivacyPolicy}
                placeholder="Write your privacy policy with headings, bullet points, bold text..."
                minHeight="280px"
              />

              <RichTextEditor
                label="Return & Refund Policy"
                value={refundPolicy}
                onChange={setRefundPolicy}
                placeholder="Write your refund/cancellation policy..."
                minHeight="250px"
              />

              <RichTextEditor
                label="Terms & Conditions"
                value={termsConditions}
                onChange={setTermsConditions}
                placeholder="Write your terms and conditions..."
                minHeight="250px"
              />

              <RichTextEditor
                label="Shipping Policy"
                value={shippingPolicy}
                onChange={setShippingPolicy}
                placeholder="Write your shipping policy..."
                minHeight="200px"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center space-x-2 px-8 py-3 bg-[#cca05b] text-[#15171c] font-black text-xs rounded-2xl shadow hover:bg-[#d8ae69] transition-all disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : savedSuccess ? 'Policies Updated!' : 'Save Policies'}</span>
            </button>
          </div>
        </form>
      )}

      {/* 3. BANNERS SECTION */}
      {activeTab === 'banners' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-gray-900">Promotional Store Banners</h2>
            <button
              onClick={() => setShowBannerModal(true)}
              className="inline-flex items-center space-x-1.5 px-4 py-2 bg-[#cca05b] text-[#15171c] font-black text-xs rounded-xl shadow"
            >
              <Plus className="w-4 h-4" />
              <span>New Banner</span>
            </button>
          </div>

          {banners.length === 0 ? (
            <div className="bg-white rounded-3xl p-12 text-center text-xs font-bold text-gray-400">
              No promotional banners created yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {banners.map((b) => (
                <div key={b.id} className="bg-white rounded-3xl border border-gray-100 shadow-sm p-4 space-y-3">
                  <div className="h-32 rounded-2xl bg-gray-100 overflow-hidden relative">
                    <img src={b.image_url} alt={b.title} className="w-full h-full object-cover" />
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-sm text-white text-[10px] font-bold uppercase">
                      {b.department || 'global'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="font-bold text-gray-900 text-sm">{b.title}</h4>
                      <span className="text-[11px] text-gray-400">{b.cta_text} → {b.cta_link}</span>
                    </div>
                    <button
                      onClick={() => handleDeleteBanner(b.id)}
                      className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. OFFERS & PROMO CODES */}
      {activeTab === 'offers' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-gray-900">Coupon Offers & Promotional Codes</h2>
            <button
              onClick={() => setShowOfferModal(true)}
              className="inline-flex items-center space-x-1.5 px-4 py-2 bg-[#cca05b] text-[#15171c] font-black text-xs rounded-xl shadow"
            >
              <Plus className="w-4 h-4" />
              <span>Create Coupon Code</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {offers.map((off) => (
              <div key={off.id} className="bg-white rounded-3xl border border-gray-100 shadow-sm p-5 space-y-3 flex flex-col justify-between">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-[#cca05b] font-mono font-black text-xs">
                      {off.code}
                    </span>
                    <button
                      onClick={() => handleDeleteOffer(off.id)}
                      className="text-gray-400 hover:text-rose-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <h4 className="font-bold text-gray-900 text-sm pt-2">{off.title}</h4>
                  <span className="text-xs font-extrabold text-emerald-600 block">
                    {off.discount_percentage}% Instant Discount
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 5. STRIPS SECTION */}
      {activeTab === 'strips' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-gray-900">Website Strips (Fashion)</h2>
            <button
              onClick={openNewStripModal}
              className="inline-flex items-center space-x-1.5 px-4 py-2 bg-[#cca05b] text-[#15171c] font-black text-xs rounded-xl shadow"
            >
              <Plus className="w-4 h-4" />
              <span>Add Strip</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {strips.map((s) => (
              <div key={s.id || s._id} className="bg-white rounded-3xl border border-gray-100 shadow-sm p-4 space-y-3 cursor-pointer hover:shadow-md transition-shadow" onClick={() => handleEditStrip(s)}>
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-1 rounded-lg bg-gray-100 text-gray-800 font-bold text-xs uppercase">
                    {s.strip_type}
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                    {s.is_active ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <div className="space-y-1 max-h-24 overflow-hidden relative">
                  {Array.isArray(s.text_content) ? s.text_content.map((text: string, i: number) => (
                    <p key={i} className="text-xs text-gray-700 truncate">{text}</p>
                  )) : (
                    <p className="text-xs text-gray-700 truncate">{s.text_content}</p>
                  )}
                </div>
                <div className="flex items-center gap-3 pt-2 border-t border-gray-50">
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] font-bold text-gray-400 uppercase">BG</span>
                    <div className="w-4 h-4 rounded-full border border-gray-200" style={{ backgroundColor: s.bg_color }} title="Background Color"></div>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] font-bold text-gray-400 uppercase">Text</span>
                    <div className="w-4 h-4 rounded-full border border-gray-200" style={{ backgroundColor: s.text_color }} title="Text Color"></div>
                  </div>
                  <span className="text-[10px] text-gray-400 ml-auto">Order: {s.sort_order}</span>
                </div>
              </div>
            ))}
            {strips.length === 0 && (
              <div className="col-span-full py-8 text-center text-xs font-bold text-gray-400 bg-gray-50 rounded-2xl border border-dashed border-gray-200">
                No strips found. Add one to show a marquee or top offer strip!
              </div>
            )}
          </div>
        </div>
      )}

      {/* Banner Creation Modal */}
      {showBannerModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-4 text-left">
            <h3 className="text-lg font-black text-gray-900">Add Promotional Banner</h3>
            <form onSubmit={handleCreateBanner} className="space-y-3">
              <input
                type="text"
                required
                value={bannerTitle}
                onChange={(e) => setBannerTitle(e.target.value)}
                placeholder="Banner Title"
                className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs font-bold"
              />
              <input
                type="url"
                required
                value={bannerImage}
                onChange={(e) => setBannerImage(e.target.value)}
                placeholder="Banner Image URL"
                className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={bannerCtaText}
                  onChange={(e) => setBannerCtaText(e.target.value)}
                  placeholder="CTA Text (EXPLORE NOW)"
                  className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs"
                />
                <select
                  value={bannerDepartment}
                  onChange={(e) => setBannerDepartment(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs font-bold"
                >
                  <option value="global">Global (Both)</option>
                  <option value="fashion">Fashion Store Only</option>
                  <option value="numismatics">Coins Store Only</option>
                </select>
              </div>
              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBannerModal(false)}
                  className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 font-bold text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#cca05b] text-[#15171c] font-bold text-xs shadow"
                >
                  Publish Banner
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Offer Modal */}
      {showOfferModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-4 text-left">
            <h3 className="text-lg font-black text-gray-900">Create Promo Discount Code</h3>
            <form onSubmit={handleCreateOffer} className="space-y-3">
              <input
                type="text"
                required
                value={offerTitle}
                onChange={(e) => setOfferTitle(e.target.value)}
                placeholder="Offer Title (e.g. Diwali Fest)"
                className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs font-bold"
              />
              <input
                type="text"
                required
                value={offerCode}
                onChange={(e) => setOfferCode(e.target.value.toUpperCase())}
                placeholder="PROMO CODE (e.g. FESTIVE20)"
                className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs font-mono font-bold"
              />
              <input
                type="number"
                min={1}
                max={100}
                value={offerDiscount}
                onChange={(e) => setOfferDiscount(Number(e.target.value))}
                placeholder="Discount %"
                className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs font-bold"
              />
              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOfferModal(false)}
                  className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 font-bold text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#cca05b] text-[#15171c] font-bold text-xs shadow"
                >
                  Create Code
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Strip Modal */}
      {showStripModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 sm:p-8 max-w-md w-full shadow-2xl space-y-4 text-left">
            <h3 className="text-lg font-black text-gray-900">{stripId ? 'Edit' : 'Add'} Website Strip</h3>
            <form onSubmit={handleSaveStrip} className="space-y-3">
              <select
                value={stripType}
                onChange={(e) => setStripType(e.target.value as any)}
                className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs font-bold"
              >
                <option value="offer">Top Offer Strip (offer)</option>
                <option value="marquee">Information Marquee (marquee)</option>
              </select>
              <textarea
                required
                rows={4}
                value={stripTextContent}
                onChange={(e) => setStripTextContent(e.target.value)}
                placeholder="Text Content (One item per line)"
                className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col space-y-1">
                  <label className="text-[10px] font-bold text-gray-500 uppercase">Background Color</label>
                  <input
                    type="color"
                    value={stripBgColor}
                    onChange={(e) => setStripBgColor(e.target.value)}
                    className="w-full h-8 bg-gray-50 border border-gray-200 rounded-lg cursor-pointer"
                  />
                </div>
                <div className="flex flex-col space-y-1">
                  <label className="text-[10px] font-bold text-gray-500 uppercase">Text Color</label>
                  <input
                    type="color"
                    value={stripTextColor}
                    onChange={(e) => setStripTextColor(e.target.value)}
                    className="w-full h-8 bg-gray-50 border border-gray-200 rounded-lg cursor-pointer"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col space-y-1">
                  <label className="text-[10px] font-bold text-gray-500 uppercase">Sort Order</label>
                  <input
                    type="number"
                    value={stripSortOrder}
                    onChange={(e) => setStripSortOrder(Number(e.target.value))}
                    className="w-full bg-gray-50 border border-gray-200 px-3 py-2 rounded-xl text-xs font-bold"
                  />
                </div>
                <div className="flex items-center space-x-2 pt-5">
                  <input
                    type="checkbox"
                    id="isActive"
                    checked={stripIsActive}
                    onChange={(e) => setStripIsActive(e.target.checked)}
                    className="w-4 h-4 rounded border-gray-300 text-[#cca05b] focus:ring-[#cca05b]"
                  />
                  <label htmlFor="isActive" className="text-xs font-bold text-gray-700">Is Active?</label>
                </div>
              </div>
              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowStripModal(false)}
                  className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 font-bold text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#cca05b] text-[#15171c] font-bold text-xs shadow"
                >
                  Save Strip
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}