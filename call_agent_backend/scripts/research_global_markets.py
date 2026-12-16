"""Research international business prospects without creating drafts or sending mail."""

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
import csv
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from env_loader import load_project_env

load_project_env()

from campaign_registry import get_campaigns, update_campaign
from email_campaign import get_email_campaign, save_email_campaign
from mongo_client import mongo_client
from prospect_discovery import discover_prospects


MARKETS = [
    # Previously researched Australia and UAE; rerun with varied business types.
    ("Adelaide, South Australia, Australia", "Australia"),
    ("Albury, New South Wales, Australia", "Australia"),
    ("Ballarat, Victoria, Australia", "Australia"),
    ("Bendigo, Victoria, Australia", "Australia"),
    ("Brisbane, Queensland, Australia", "Australia"),
    ("Bunbury, Western Australia, Australia", "Australia"),
    ("Cairns, Queensland, Australia", "Australia"),
    ("Canberra, Australian Capital Territory, Australia", "Australia"),
    ("Central Coast, New South Wales, Australia", "Australia"),
    ("Coffs Harbour, New South Wales, Australia", "Australia"),
    ("Dandenong, Victoria, Australia", "Australia"),
    ("Darwin, Northern Territory, Australia", "Australia"),
    ("Frankston, Victoria, Australia", "Australia"),
    ("Fremantle, Western Australia, Australia", "Australia"),
    ("Geelong, Victoria, Australia", "Australia"),
    ("Gold Coast, Queensland, Australia", "Australia"),
    ("Hobart, Tasmania, Australia", "Australia"),
    ("Ipswich, Queensland, Australia", "Australia"),
    ("Joondalup, Western Australia, Australia", "Australia"),
    ("Launceston, Tasmania, Australia", "Australia"),
    ("Liverpool, New South Wales, Australia", "Australia"),
    ("Logan, Queensland, Australia", "Australia"),
    ("Mackay, Queensland, Australia", "Australia"),
    ("Mandurah, Western Australia, Australia", "Australia"),
    ("Melbourne, Victoria, Australia", "Australia"),
    ("Newcastle, New South Wales, Australia", "Australia"),
    ("Parramatta, New South Wales, Australia", "Australia"),
    ("Penrith, New South Wales, Australia", "Australia"),
    ("Perth, Western Australia, Australia", "Australia"),
    ("Port Macquarie, New South Wales, Australia", "Australia"),
    ("Ringwood, Victoria, Australia", "Australia"),
    ("Rockhampton, Queensland, Australia", "Australia"),
    ("Sunshine Coast, Queensland, Australia", "Australia"),
    ("Sutherland Shire, New South Wales, Australia", "Australia"),
    ("Sydney, New South Wales, Australia", "Australia"),
    ("Toowoomba, Queensland, Australia", "Australia"),
    ("Townsville, Queensland, Australia", "Australia"),
    ("Wagga Wagga, New South Wales, Australia", "Australia"),
    ("Werribee, Victoria, Australia", "Australia"),
    ("Wollongong, New South Wales, Australia", "Australia"),
    ("Abu Dhabi, United Arab Emirates", "United Arab Emirates"),
    ("Ajman, United Arab Emirates", "United Arab Emirates"),
    ("Dubai, United Arab Emirates", "United Arab Emirates"),
    ("Fujairah, United Arab Emirates", "United Arab Emirates"),
    ("Ras Al Khaimah, United Arab Emirates", "United Arab Emirates"),
    ("Sharjah, United Arab Emirates", "United Arab Emirates"),
    ("Umm Al Quwain, United Arab Emirates", "United Arab Emirates"),
    # USA, Canada, UK, Ireland, New Zealand, Singapore, South Africa, India,
    # Germany, France and the Netherlands.
    ("New York City, New York, United States", "United States"),
    ("Los Angeles, California, United States", "United States"),
    ("Chicago, Illinois, United States", "United States"),
    ("Houston, Texas, United States", "United States"),
    ("Dallas, Texas, United States", "United States"),
    ("Atlanta, Georgia, United States", "United States"),
    ("Miami, Florida, United States", "United States"),
    ("Seattle, Washington, United States", "United States"),
    ("San Francisco, California, United States", "United States"),
    ("Denver, Colorado, United States", "United States"),
    ("Boston, Massachusetts, United States", "United States"),
    ("Phoenix, Arizona, United States", "United States"),
    ("Austin, Texas, United States", "United States"),
    ("Charlotte, North Carolina, United States", "United States"),
    ("Nashville, Tennessee, United States", "United States"),
    ("Washington, District of Columbia, United States", "United States"),
    ("Toronto, Ontario, Canada", "Canada"),
    ("Vancouver, British Columbia, Canada", "Canada"),
    ("Montreal, Quebec, Canada", "Canada"),
    ("Calgary, Alberta, Canada", "Canada"),
    ("Ottawa, Ontario, Canada", "Canada"),
    ("London, England, United Kingdom", "United Kingdom"),
    ("Manchester, England, United Kingdom", "United Kingdom"),
    ("Birmingham, England, United Kingdom", "United Kingdom"),
    ("Leeds, England, United Kingdom", "United Kingdom"),
    ("Edinburgh, Scotland, United Kingdom", "United Kingdom"),
    ("Dublin, Ireland", "Ireland"),
    ("Cork, Ireland", "Ireland"),
    ("Auckland, New Zealand", "New Zealand"),
    ("Wellington, New Zealand", "New Zealand"),
    ("Christchurch, New Zealand", "New Zealand"),
    ("Singapore, Singapore", "Singapore"),
    ("Johannesburg, South Africa", "South Africa"),
    ("Cape Town, South Africa", "South Africa"),
    ("Durban, South Africa", "South Africa"),
    ("Pretoria, South Africa", "South Africa"),
    ("Mumbai, Maharashtra, India", "India"),
    ("Bengaluru, Karnataka, India", "India"),
    ("Delhi, India", "India"),
    ("Hyderabad, Telangana, India", "India"),
    ("Chennai, Tamil Nadu, India", "India"),
    ("Pune, Maharashtra, India", "India"),
    ("Ahmedabad, Gujarat, India", "India"),
    ("Surat, Gujarat, India", "India"),
    ("Kolkata, West Bengal, India", "India"),
    ("Jaipur, Rajasthan, India", "India"),
    ("Lucknow, Uttar Pradesh, India", "India"),
    ("Chandigarh, India", "India"),
    ("Kochi, Kerala, India", "India"),
    ("Coimbatore, Tamil Nadu, India", "India"),
    ("Indore, Madhya Pradesh, India", "India"),
    ("Berlin, Germany", "Germany"),
    ("Munich, Germany", "Germany"),
    ("Frankfurt, Germany", "Germany"),
    ("Hamburg, Germany", "Germany"),
    ("Paris, France", "France"),
    ("Lyon, France", "France"),
    ("Marseille, France", "France"),
    ("Amsterdam, Netherlands", "Netherlands"),
    ("Rotterdam, Netherlands", "Netherlands"),
    # Japan, South Korea, Switzerland, Sweden, Norway, Spain, Italy, Brazil,
    # Mexico, Saudi Arabia, Poland, Portugal, Turkey, Philippines, Malaysia,
    # Indonesia, Thailand, Vietnam, Hong Kong and Taiwan.
    ("Tokyo, Japan", "Japan"),
    ("Osaka, Japan", "Japan"),
    ("Seoul, South Korea", "South Korea"),
    ("Zurich, Switzerland", "Switzerland"),
    ("Geneva, Switzerland", "Switzerland"),
    ("Stockholm, Sweden", "Sweden"),
    ("Oslo, Norway", "Norway"),
    ("Madrid, Spain", "Spain"),
    ("Barcelona, Spain", "Spain"),
    ("Milan, Italy", "Italy"),
    ("Rome, Italy", "Italy"),
    ("Sao Paulo, Brazil", "Brazil"),
    ("Rio de Janeiro, Brazil", "Brazil"),
    ("Mexico City, Mexico", "Mexico"),
    ("Monterrey, Mexico", "Mexico"),
    ("Riyadh, Saudi Arabia", "Saudi Arabia"),
    ("Jeddah, Saudi Arabia", "Saudi Arabia"),
    ("Warsaw, Poland", "Poland"),
    ("Krakow, Poland", "Poland"),
    ("Lisbon, Portugal", "Portugal"),
    ("Istanbul, Turkey", "Turkey"),
    ("Ankara, Turkey", "Turkey"),
    ("Manila, Philippines", "Philippines"),
    ("Cebu City, Philippines", "Philippines"),
    ("Kuala Lumpur, Malaysia", "Malaysia"),
    ("Penang, Malaysia", "Malaysia"),
    ("Jakarta, Indonesia", "Indonesia"),
    ("Denpasar, Indonesia", "Indonesia"),
    ("Bangkok, Thailand", "Thailand"),
    ("Hanoi, Vietnam", "Vietnam"),
    ("Ho Chi Minh City, Vietnam", "Vietnam"),
    ("Hong Kong, China", "Hong Kong"),
    ("Taipei, Taiwan", "Taiwan"),
]

BUSINESS_TYPES = [
    "dental clinics", "real estate agencies", "property management companies",
    "law firms", "accounting firms", "recruitment agencies",
    "HVAC contractors", "electricians", "plumbers", "roofing contractors",
    "hotels", "restaurants", "car dealerships", "auto repair shops",
    "veterinary clinics", "fitness centers", "private schools",
    "insurance agencies", "logistics companies", "commercial cleaning companies",
]

CAMPAIGN_NAME = "BuildWithRaj global AI automation research"
PROFILE_CONTEXT = (
    "Raj Mehta builds AI agents, voice AI and full-stack software, including "
    "OpenAI/Claude integrations, RAG, n8n workflows, API/webhook integrations, "
    "CRM automation, Python/FastAPI, Node.js and React/Next.js. Research only; "
    "do not create marketing drafts or infer consent from a public email address."
)
OUTPUT = Path(__file__).resolve().parents[2] / "output"


def main():
    if not mongo_client.is_connected():
        raise RuntimeError("Database unavailable")
    unique_locations = list(dict.fromkeys(location for location, _ in MARKETS))
    if len(unique_locations) != len(MARKETS):
        raise ValueError("Market list has duplicate location entries")
    now = datetime.utcnow()
    locations = "; ".join(unique_locations)

    campaigns = get_campaigns()
    for campaign in campaigns:
        if campaign["id"] == "usa-ai-automation-outreach":
            update_campaign(campaign["id"], {
                "name": CAMPAIGN_NAME,
                "status": "paused",
                "audience": "Businesses across 33 major countries and regions; 140 city markets",
                "description": "Research AI automation prospects across home services, healthcare, property, professional services, hospitality, retail, education, logistics and other sectors. Prospect marketing consent remains unverified.",
                "goal": "Build a broad, deduplicated research list for later consent-aware review and role-specific outreach.",
                "scrape_intent": "Research businesses that handle inbound calls, customer questions, appointments, bookings, lead intake or repetitive back-office workflows.",
                "context_mode": "campaign",
                "campaign_context": PROFILE_CONTEXT,
                "scrape": {**campaign["scrape"], "location": locations, "query": "businesses with customer enquiry and workflow automation needs", "max_results": 10, "create_drafts": False},
            })
            break

    # Keep the live sender paused and prevent its background discovery loop.
    save_email_campaign({"status": "paused", "discovery_enabled": False, "discovery_location": locations})

    jobs = []
    for index, (location, country) in enumerate(MARKETS):
        first = BUSINESS_TYPES[(index * 2) % len(BUSINESS_TYPES)]
        second = BUSINESS_TYPES[(index * 2 + 1) % len(BUSINESS_TYPES)]
        jobs.extend((location, country, query) for query in (first, second))

    report_path = OUTPUT / "global_research_run_2026-11-12.json"
    OUTPUT.mkdir(exist_ok=True)
    before = mongo_client.email_outbox.count_documents({})
    report = {"started_at_utc": now.isoformat() + "Z", "markets": len(MARKETS), "countries_and_regions": len({country for _, country in MARKETS}), "queries": len(jobs), "categories": BUSINESS_TYPES, "status": "researching", "results": []}
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {
            pool.submit(
                discover_prospects,
                query,
                location,
                10,
                False,
                context_mode="campaign",
                shared_context=PROFILE_CONTEXT,
                campaign_name=CAMPAIGN_NAME,
                scrape_intent="Research only; public listing is not marketing consent.",
            ): (location, country, query)
            for location, country, query in jobs
        }
        for future in as_completed(futures):
            location, country, query = futures[future]
            try:
                result = future.result()
                row = {"market": location, "country": country, "query": query, "found": result["found"], "public_email_found": result["ready"], "error": ""}
            except Exception as exc:
                row = {"market": location, "country": country, "query": query, "found": 0, "public_email_found": 0, "error": type(exc).__name__}
            report["results"].append(row)
            if len(report["results"]) % 10 == 0 or row["error"]:
                print(json.dumps({"completed": len(report["results"]), "total": len(jobs), **row}), flush=True)
            if len(report["results"]) % 10 == 0 or len(report["results"]) == len(jobs):
                report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    # Mark all rows updated by this run as research only, with consent unknown.
    mongo_client.campaign_prospects.update_many(
        {"updated_at": {"$gte": now}},
        {"$set": {"marketing_consent_status": "unknown", "research_only": True}},
    )

    outbox_after = mongo_client.email_outbox.count_documents({})
    report["finished_at_utc"] = datetime.utcnow().isoformat() + "Z"
    report["status"] = "completed"
    report["totals"] = {
        "markets": len(MARKETS),
        "countries_and_regions": len({country for _, country in MARKETS}),
        "queries": len(jobs),
        "found": sum(row["found"] for row in report["results"]),
        "public_email_found": sum(row["public_email_found"] for row in report["results"]),
        "query_errors": sum(bool(row["error"]) for row in report["results"]),
        "outbox_before": before,
        "outbox_after": outbox_after,
        "emails_sent": 0,
        "drafts_created": 0,
    }
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    # Combine with the earlier AU/UAE export without exposing addresses or phones.
    previous_path = OUTPUT / "au_uae_business_research_leads_2026-11-12.csv"
    combined_path = OUTPUT / "global_business_research_leads_2026-11-12.csv"
    fields = ["company", "country", "market", "industry", "website", "google_maps_url", "discovery_query", "public_email_found", "marketing_consent_status", "contact_status", "last_checked_utc"]
    records = {}
    if previous_path.exists():
        with previous_path.open(encoding="utf-8-sig", newline="") as handle:
            for old in csv.DictReader(handle):
                key = (old.get("website") or old.get("company") or "").strip().lower()
                if key:
                    records[key] = {**old, "marketing_consent_status": "unknown", "contact_status": "research_only"}
    market_lookup = {location: country for location, country in MARKETS}
    for prospect in mongo_client.campaign_prospects.find({"updated_at": {"$gte": now}}, {"company_name": 1, "website": 1, "google_maps_url": 1, "primary_type": 1, "discovery_query": 1, "discovery_location": 1, "email": 1, "updated_at": 1}):
        location = prospect.get("discovery_location", "")
        key = (prospect.get("website") or prospect.get("company_name") or "").strip().lower()
        if not key:
            continue
        records[key] = {
            "company": prospect.get("company_name", ""),
            "country": market_lookup.get(location, ""),
            "market": location,
            "industry": prospect.get("primary_type", ""),
            "website": prospect.get("website", ""),
            "google_maps_url": prospect.get("google_maps_url", ""),
            "discovery_query": prospect.get("discovery_query", ""),
            "public_email_found": bool(prospect.get("email")),
            "marketing_consent_status": "unknown",
            "contact_status": "research_only",
            "last_checked_utc": str(prospect.get("updated_at", "")),
        }
    with combined_path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(records.values())

    print(json.dumps({"report": str(report_path), "leads_csv": str(combined_path), **report["totals"]}), flush=True)


if __name__ == "__main__":
    main()
