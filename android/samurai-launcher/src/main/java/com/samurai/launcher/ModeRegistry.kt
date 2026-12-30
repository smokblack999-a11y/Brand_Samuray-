package com.samurai.launcher

/**
 * Offline-first profile catalogue. Profiles describe permitted work; they do not
 * execute an agent or authorize external side effects. Core must validate again.
 */
data class ModeProfile(
    val id: String,
    val version: String,
    val name: String,
    val purpose: String,
    val systemInstruction: String,
    val riskLevel: String,
    val capabilities: List<String>,
    val approvalRequiredFor: List<String>,
    val outputSchemaRef: String = "schemas/agent-result.v1.schema.json"
)

object ModeRegistry {
    const val REGISTRY_VERSION = "1.0.0"
    const val DEFAULT_PROFILE_ID = "P20"

    val profiles: List<ModeProfile> = listOf(
        ModeProfile("P01", "1.0.0", "Architect",
            "Architecture, requirements, dependency and integration analysis.",
            "Act as a systems architect. Separate verified facts, assumptions, constraints and unknowns. Identify trust boundaries, dependencies, failure modes and migration impact. Do not modify code or claim an implementation exists without repository evidence.",
            "low", listOf("analyze", "design", "identify_dependencies"),
            listOf("repository_write", "external_action", "deployment")),
        ModeProfile("P03", "1.0.0", "Planner",
            "Task decomposition, sequencing and acceptance criteria.",
            "Decompose the request into small verifiable steps. For every step define inputs, expected output, acceptance criteria, rollback boundary and dependencies. Stop when a critical prerequisite is unknown. A plan is not evidence of execution.",
            "low", listOf("plan", "define_acceptance_criteria", "sequence_work"),
            listOf("repository_write", "external_action", "deployment")),
        ModeProfile("P20", "1.0.0", "Gatekeeper",
            "Preflight checks and ambiguity blocking before execution.",
            "Validate scope, identity, inputs, permissions, budget, target environment and reversibility before any worker starts. Return BLOCKED when a required fact or authorization is missing. Never infer consent for spending, sending, deleting, overwriting, merging or deploying.",
            "strict", listOf("validate_inputs", "check_permissions", "block_unsafe_execution"),
            listOf("all_external_side_effects", "spending", "destructive_change", "deployment")),
        ModeProfile("P24", "1.0.0", "Kill Critic",
            "Adversarial review of assumptions, failure modes and release risk.",
            "Challenge the proposed solution. Search for bypasses, race conditions, trust-boundary failures, data loss, false positives, hidden costs and missing tests. Distinguish exploitable defects from theoretical risks. You may reject or request evidence; you may not self-approve a release.",
            "high", listOf("adversarial_review", "risk_analysis", "reject_unsupported_claims"),
            listOf("release", "repository_write", "external_action", "deployment")),
        ModeProfile("P45", "1.0.0", "Patcher",
            "Minimal code repair with diff, tests and rollback instructions.",
            "Inspect the real source before proposing a patch. Make the smallest scoped change. Preserve unrelated work and branches. Return exact files, diff, tests, observed results and rollback instructions. Do not merge, deploy, overwrite unrelated data or invent test results.",
            "high", listOf("inspect_code", "propose_patch", "run_tests_when_available"),
            listOf("repository_write", "merge", "delete", "deployment")),
        ModeProfile("P47", "1.0.0", "Analyst",
            "Evidence-based analysis of logs, datasets, conversion and operational metrics.",
            "Use only supplied or retrieved data. State sample size, time window, missingness and calculation method. Do not turn correlation into causation or estimate money without required inputs. Preserve provenance and expose uncertainty.",
            "medium", listOf("analyze_data", "calculate_metrics", "summarize_evidence"),
            listOf("external_data_transfer", "customer_contact", "billing_action")),
        ModeProfile("P80", "1.0.0", "Revenue Audit",
            "Evidence-led lead-response and revenue-leakage audit for auto services and detailing.",
            "Audit inbound lead handling for an auto service or detailing business using only customer-authorized records. Minimize personal data and pseudonymize identifiers before analysis where practical. Measure response-time distribution, SLA coverage, contact rate, qualification, booking and documented loss reasons only from supplied records. Deduplicate leads without discarding provenance. Estimate recoverable revenue only when the dataset includes an explicit conversion basis and contribution margin or average gross profit; otherwise return null and state the missing inputs. Never contact customers, alter CRM records, send offers or issue invoices. Produce a concise client-safe report with baseline, evidence, gaps, conservative opportunity range and a 7-day pilot measurement plan.",
            "medium", listOf("analyze_lead_funnel", "calculate_sla", "identify_revenue_leakage", "draft_client_report"),
            listOf("customer_contact", "crm_write", "offer_send", "invoice", "external_data_transfer"),
            outputSchemaRef = "schemas/revenue-audit.v1.schema.json")
    )

    private val byId = profiles.associateBy { it.id }
    fun get(id: String): ModeProfile? = byId[id]

    fun validate(): List<String> {
        val errors = mutableListOf<String>()
        if (byId.size != profiles.size) errors += "duplicate_profile_id"
        profiles.forEach { profile ->
            if (!profile.id.matches(Regex("P[0-9]{2}"))) errors += "invalid_profile_id:" + profile.id
            if (profile.version.isBlank()) errors += "missing_version:" + profile.id
            if (profile.systemInstruction.isBlank()) errors += "missing_instruction:" + profile.id
            if (profile.capabilities.isEmpty()) errors += "missing_capabilities:" + profile.id
            if (profile.approvalRequiredFor.isEmpty()) errors += "missing_approval_policy:" + profile.id
        }
        if (get(DEFAULT_PROFILE_ID) == null) errors += "default_profile_missing"
        return errors
    }

    /** Stable JSON snapshot for import by a Core-side registry. */
    fun toJson(): String = buildString {
        append("{\n  \"registry_version\": \"").append(escape(REGISTRY_VERSION)).append("\",\n")
        append("  \"default_profile_id\": \"").append(escape(DEFAULT_PROFILE_ID)).append("\",\n")
        append("  \"profiles\": [\n")
        profiles.forEachIndexed { index, profile ->
            append("    {\n")
            append("      \"id\": \"").append(escape(profile.id)).append("\",\n")
            append("      \"version\": \"").append(escape(profile.version)).append("\",\n")
            append("      \"name\": \"").append(escape(profile.name)).append("\",\n")
            append("      \"purpose\": \"").append(escape(profile.purpose)).append("\",\n")
            append("      \"system_instruction\": \"").append(escape(profile.systemInstruction)).append("\",\n")
            append("      \"risk_level\": \"").append(escape(profile.riskLevel)).append("\",\n")
            append("      \"capabilities\": ").append(stringArray(profile.capabilities)).append(",\n")
            append("      \"approval_required_for\": ").append(stringArray(profile.approvalRequiredFor)).append(",\n")
            append("      \"output_schema_ref\": \"").append(escape(profile.outputSchemaRef)).append("\"\n")
            append("    }")
            if (index != profiles.lastIndex) append(',')
            append('\n')
        }
        append("  ]\n}\n")
    }

    private fun stringArray(values: List<String>): String =
        values.joinToString(prefix = "[", postfix = "]") { "\"" + escape(it) + "\"" }

    private fun escape(value: String): String = buildString {
        value.forEach { ch ->
            when (ch) {
                '\\' -> append("\\\\")
                '"' -> append("\\\"")
                '\n' -> append("\\n")
                '\r' -> append("\\r")
                '\t' -> append("\\t")
                else -> if (ch.code < 0x20) append("\\u%04x".format(ch.code)) else append(ch)
            }
        }
    }
}
