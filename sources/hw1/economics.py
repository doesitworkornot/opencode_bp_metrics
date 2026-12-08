"""Reproduce the educational model; inputs are assumptions, not observed data.

Run from the repository root:
    python hw_1/economics.py --output hw_1/economics_results.json

Only the Python standard library is required. Revenue is recognized on accepted
comparable work packages, not on tickets, generated code, or attempted runs.
"""

import argparse
import json
import math
from dataclasses import asdict, dataclass, replace
from pathlib import Path


@dataclass(frozen=True)
class Model:
    developers: int = 7
    paid_hours_per_person: int = 160
    employer_cost_per_person_rub: int = 300_000
    shared_overhead_hours: int = 280
    baseline_hours_per_accepted_package: int = 28
    shared_infrastructure_rub: int = 70_000
    baseline_llm_subscriptions_rub: int = 35_000
    future_platform_fixed_rub: int = 45_000
    future_maintenance_hours: int = 40
    first_month_onboarding_hours: int = 80
    accepted_package_price_rub: int = 100_000
    demand_packages_per_month: int = 45
    integration_setup_rub: int = 400_000
    external_training_rub: int = 100_000
    context_and_validation_setup_rub: int = 100_000
    months: int = 12

    @property
    def payroll_rub(self):
        return self.developers * self.employer_cost_per_person_rub

    @property
    def baseline_available_hours(self):
        return (
            self.developers * self.paid_hours_per_person
            - self.shared_overhead_hours
        )

    @property
    def implementation_rub(self):
        return (
            self.integration_setup_rub
            + self.external_training_rub
            + self.context_and_validation_setup_rub
        )


@dataclass(frozen=True)
class Scenario:
    name: str
    human_hours_per_accepted_package: int
    agent_cost_per_accepted_package_rub: int


SCENARIOS = (
    Scenario("conservative", 22, 4_000),
    Scenario("base", 16, 3_000),
    Scenario("optimistic", 12, 2_500),
)


def monthly(model, scenario=None, first_month=False):
    """Count all paid labor; maintenance/onboarding reduce capacity, not payroll.

    Per-accepted-package time and agent cost include allocated failed attempts,
    cancellations, and rework. There is no second success-rate multiplier.
    """
    available = model.baseline_available_hours
    human_hours = model.baseline_hours_per_accepted_package
    variable_cost = 0
    fixed_cost = (
        model.payroll_rub
        + model.shared_infrastructure_rub
        + model.baseline_llm_subscriptions_rub
    )
    if scenario is not None:
        available -= model.future_maintenance_hours
        if first_month:
            available -= model.first_month_onboarding_hours
        human_hours = scenario.human_hours_per_accepted_package
        variable_cost = scenario.agent_cost_per_accepted_package_rub
        fixed_cost = (
            model.payroll_rub
            + model.shared_infrastructure_rub
            + model.future_platform_fixed_rub
        )

    if human_hours <= 0 or variable_cost < 0 or model.demand_packages_per_month < 0:
        raise ValueError("Hours must be positive; costs and demand nonnegative")
    available = max(0, available)
    capacity = math.floor(available / human_hours)
    accepted = min(capacity, model.demand_packages_per_month)
    operating_cost = fixed_cost + accepted * variable_cost
    revenue = accepted * model.accepted_package_price_rub
    return {
        "available_delivery_hours": available,
        "human_hours_per_accepted_package": human_hours,
        "technical_capacity_packages": capacity,
        "accepted_packages": accepted,
        "delivery_hours_used": accepted * human_hours,
        "delivery_hours_unused": available - accepted * human_hours,
        "fixed_operating_cost_rub": fixed_cost,
        "variable_agent_cost_rub": accepted * variable_cost,
        "operating_cost_rub": operating_cost,
        "revenue_rub": revenue,
        "operating_result_rub": revenue - operating_cost,
        "cost_per_accepted_package_rub": (
            operating_cost / accepted if accepted else None
        ),
    }


def compare(model, scenario):
    if model.months < 1:
        raise ValueError("The evaluation horizon must include at least one month")
    before = monthly(model)
    steady = monthly(model, scenario)
    first = monthly(model, scenario, first_month=True)
    remaining_months = model.months - 1
    additional_revenue = (
        first["revenue_rub"]
        + remaining_months * steady["revenue_rub"]
        - model.months * before["revenue_rub"]
    )
    additional_operating_cost = (
        first["operating_cost_rub"]
        + remaining_months * steady["operating_cost_rub"]
        - model.months * before["operating_cost_rub"]
    )
    investment = model.implementation_rub
    net_effect = additional_revenue - additional_operating_cost - investment
    additional_outlays = investment + max(0, additional_operating_cost)
    first_gain = first["operating_result_rub"] - before["operating_result_rub"]
    steady_gain = steady["operating_result_rub"] - before["operating_result_rub"]

    # Linear interpolation within months; starts at operation, not project start.
    if first_gain >= investment and first_gain > 0:
        payback = investment / first_gain
    elif steady_gain > 0:
        payback = 1 + (investment - first_gain) / steady_gain
    else:
        payback = None

    contribution_per_package = (
        model.accepted_package_price_rub
        - scenario.agent_cost_per_accepted_package_rub
    )
    required = None
    if contribution_per_package > 0:
        required = max(
            0,
            math.ceil(
                (
                    steady["fixed_operating_cost_rub"]
                    + before["operating_result_rub"]
                )
                / contribution_per_package
            ),
        )

    return {
        "assumptions": asdict(scenario),
        "steady_month": steady,
        "first_month": first,
        "monthly_operating_result_delta_rub": steady_gain,
        "first_month_operating_result_delta_rub": first_gain,
        "annual": {
            "months": model.months,
            "accepted_packages": (
                first["accepted_packages"]
                + remaining_months * steady["accepted_packages"]
            ),
            "additional_revenue_rub": additional_revenue,
            "additional_operating_cost_rub": additional_operating_cost,
            "implementation_rub": investment,
            "total_additional_outlays_rub": additional_outlays,
            "net_effect_rub": net_effect,
            "roi_percent": (
                100 * net_effect / additional_outlays
                if additional_outlays else None
            ),
        },
        "payback_months_from_operation_linear_estimate": payback,
        "required_accepted_packages_to_match_baseline_operating_result": required,
        "required_volume_within_technical_capacity": (
            required <= steady["technical_capacity_packages"]
            if required is not None else False
        ),
    }


def sensitivity(model, base_scenario):
    rows = []
    variations = (
        ("demand_packages_per_month", (30, 38, 45, 60)),
        ("human_hours_per_accepted_package", (12, 16, 22, 28)),
        ("agent_cost_per_accepted_package_rub", (1_000, 3_000, 8_000, 15_000)),
        ("accepted_package_price_rub", (80_000, 100_000, 120_000)),
    )
    for parameter, values in variations:
        for value in values:
            changed_model = model
            changed_scenario = base_scenario
            if parameter in asdict(model):
                changed_model = replace(model, **{parameter: value})
            else:
                changed_scenario = replace(base_scenario, **{parameter: value})
            result = compare(changed_model, changed_scenario)
            rows.append({
                "parameter": parameter,
                "value": value,
                "accepted_packages": result["steady_month"]["accepted_packages"],
                "monthly_operating_result_delta_rub": result[
                    "monthly_operating_result_delta_rub"
                ],
                "annual_net_effect_rub": result["annual"]["net_effect_rub"],
                "roi_percent": result["annual"]["roi_percent"],
            })
    return rows


def rounded(value):
    if isinstance(value, float):
        return round(value, 2)
    if isinstance(value, dict):
        return {key: rounded(item) for key, item in value.items()}
    if isinstance(value, list):
        return [rounded(item) for item in value]
    return value


def build_report():
    model = Model()
    return rounded({
        "status": "educational_forecast_not_observed_results",
        "currency": "RUB",
        "input_source": "00_scope_and_assumptions.md; synthetic assumptions",
        "model_assumptions": asdict(model),
        "baseline_month": monthly(model),
        "scenarios": {item.name: compare(model, item) for item in SCENARIOS},
        "sensitivity_one_parameter_at_a_time": sensitivity(model, SCENARIOS[1]),
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    text = json.dumps(build_report(), ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.write_text(text, encoding="utf-8")
        print(f"Written: {args.output}")
    else:
        print(text, end="")


if __name__ == "__main__":
    main()
