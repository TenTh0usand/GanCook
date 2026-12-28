mod client;
mod config;
mod error;
mod format;
mod input;
mod mcp_bridge;

use crate::client::{encode_path_segment, file_to_multipart_part, ApiClient};
use crate::config::{
    default_config_path, load_stored_config, mask_token, normalize_url, resolve_config,
    save_stored_config, StoredConfig,
};
use crate::error::CliError;
use crate::input::{
    load_batch_dishes, parse_dims_spec, parse_prep_items_spec, validate_date, validate_hhmm,
};
use clap::{Args, Parser, Subcommand, ValueEnum};
use reqwest::multipart::Form;
use serde_json::{json, Map, Value};
use std::path::PathBuf;
use std::process::ExitCode;

#[derive(Parser, Debug)]
#[command(
    name = "gancook",
    version,
    about = "Standalone Rust CLI and stdio-to-HTTP MCP bridge for GanCook v2"
)]
struct Cli {
    /// GanCook server base URL (e.g. https://gancook.10k.ren)
    #[arg(long, global = true, env = "GANCOOK_URL", value_name = "URL")]
    url: Option<String>,

    /// GanCook personal API Bearer token (gc_...)
    #[arg(long, global = true, env = "GANCOOK_TOKEN", value_name = "TOKEN")]
    token: Option<String>,

    /// Output raw machine-readable JSON for scripts and AI agents
    #[arg(long, global = true)]
    json: bool,

    /// Optional Idempotency-Key header sent on mutating requests
    #[arg(long, global = true, value_name = "KEY")]
    idempotency_key: Option<String>,

    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand, Debug)]
enum Command {
    /// Authenticate and verify local CLI credentials
    Auth {
        #[command(subcommand)]
        action: AuthCommand,
    },
    /// Fetch the 1-shot compact kitchen context snapshot (/api/v1/agent/context)
    Context,
    /// Manage meals, dish orders, photos, outings, and reviews
    Meals {
        #[command(subcommand)]
        action: MealsCommand,
    },
    /// Manage prep ledger entries and grocery receipts
    Prep {
        #[command(subcommand)]
        action: PrepCommand,
    },
    /// Browse and batch-import dishes
    Dishes {
        #[command(subcommand)]
        action: DishesCommand,
    },
    /// Toggle personal kitchen duties (prep, cook, clean)
    Duties {
        #[command(subcommand)]
        action: DutiesCommand,
    },
    /// View 18-week 4-role family kitchen statistics
    Stats,
    /// Stdio-to-HTTP MCP bridge forwarding newline-delimited JSON-RPC 2.0 to /api/mcp
    McpBridge,
}

#[derive(Subcommand, Debug)]
enum AuthCommand {
    /// Validate --url and --token via /api/v1/agent/context and save to ~/.gancook/config.json
    Login,
    /// Verify the configured token and print user and family details
    Whoami,
}

#[derive(Subcommand, Debug)]
enum MealsCommand {
    /// List meals with optional scope, kind, search query, and date filters
    List(MealsListArgs),
    /// Show detailed information for a single meal
    Show {
        /// Meal ID
        id: String,
    },
    /// Create a new meal
    Create(MealsCreateArgs),
    /// Toggle a dish order for a meal
    Order {
        /// Meal ID
        meal_id: String,
        /// Dish ID
        dish_id: String,
    },
    /// Upload a photo to a meal (multipart)
    UploadPhoto(MealsUploadPhotoArgs),
    /// Record or update dining-out details for a meal
    Outing(MealsOutingArgs),
    /// Submit or update a review for a completed meal
    Review(MealsReviewArgs),
}

#[derive(Args, Debug)]
struct MealsListArgs {
    /// Scope filter: home (upcoming + today) or all
    #[arg(long, value_enum)]
    scope: Option<MealScope>,
    /// Meal kind filter: all, home, or out
    #[arg(long, value_enum)]
    kind: Option<MealKindFilter>,
    /// Optional keyword search query
    #[arg(long)]
    q: Option<String>,
    /// Optional date filter (YYYY-MM-DD)
    #[arg(long, value_name = "YYYY-MM-DD")]
    date: Option<String>,
}

#[derive(Args, Debug)]
struct MealsCreateArgs {
    /// Meal slot type
    #[arg(long, value_enum)]
    meal_type: MealTypeArg,
    /// Meal date (YYYY-MM-DD)
    #[arg(long, value_name = "YYYY-MM-DD")]
    date: String,
    /// Dining time (HH:MM)
    #[arg(long, value_name = "HH:MM")]
    dining_time: String,
    /// Order deadline time (HH:MM)
    #[arg(long, value_name = "HH:MM")]
    deadline: String,
    /// Optional meal title
    #[arg(long)]
    title: Option<String>,
}

#[derive(Args, Debug)]
struct MealsUploadPhotoArgs {
    /// Meal ID
    meal_id: String,
    /// Path to local image file
    file_path: PathBuf,
    /// Photo source bucket: meal (default) or review
    #[arg(long, value_enum, default_value_t = PhotoSourceArg::Meal)]
    source: PhotoSourceArg,
}

#[derive(Args, Debug)]
struct MealsOutingArgs {
    /// Meal ID
    meal_id: String,
    /// Restaurant or shop name
    #[arg(long)]
    venue: Option<String>,
    /// Outing category
    #[arg(long, value_enum)]
    category: Option<OutingCategoryArg>,
    /// Total bill amount in yuan (e.g. 128.50)
    #[arg(long)]
    total: Option<String>,
    /// Number of diners
    #[arg(long)]
    headcount: Option<u32>,
    /// Actual amount paid in yuan (defaults to total if omitted)
    #[arg(long)]
    paid: Option<String>,
    /// Companion user IDs (may be repeated)
    #[arg(long = "companion", value_name = "USER_ID")]
    companions: Vec<String>,
}

#[derive(Args, Debug)]
struct MealsReviewArgs {
    /// Meal ID
    meal_id: String,
    /// Score multiplied by 10 (10..=50, e.g. 48 = 4.8 stars)
    #[arg(long, value_parser = clap::value_parser!(u8).range(10..=50))]
    score_x10: u8,
    /// Optional review comment
    #[arg(long)]
    comment: Option<String>,
    /// Optional 6-axis score dimensions as inline JSON or @file (switches mode to sci)
    #[arg(long, value_name = "JSON_OR_@FILE")]
    dims_json: Option<String>,
}

#[derive(Subcommand, Debug)]
enum PrepCommand {
    /// List prep ledger logs for a date (defaults to today)
    List {
        /// Date (YYYY-MM-DD)
        #[arg(long, value_name = "YYYY-MM-DD")]
        date: Option<String>,
    },
    /// Create a new prep ledger entry (with optional receipt/ingredient image)
    Create(PrepCreateArgs),
    /// Delete a prep ledger entry by ID
    Delete {
        /// Prep log ID
        id: String,
    },
}

#[derive(Args, Debug)]
struct PrepCreateArgs {
    /// Date (YYYY-MM-DD)
    #[arg(long, value_name = "YYYY-MM-DD")]
    date: String,
    /// Meal slot (breakfast, lunch, dinner, snack, late)
    #[arg(long, value_enum)]
    slot: MealTypeArg,
    /// Ingredient items as inline JSON array, @path/to/items.json, or @- for stdin
    #[arg(long, value_name = "JSON_OR_@FILE")]
    items_json: String,
    /// Optional note
    #[arg(long)]
    note: Option<String>,
    /// Optional local receipt or ingredient photo path
    #[arg(long, value_name = "FILE_PATH")]
    image: Option<PathBuf>,
}

#[derive(Subcommand, Debug)]
enum DishesCommand {
    /// List dishes and categories from /api/v1/menu
    List {
        /// Include archived dishes
        #[arg(long)]
        include_archived: bool,
    },
    /// Batch-import dishes from a JSON file (or `-` for stdin) via POST /api/v1/dishes/batch
    BatchImport {
        /// Path to JSON file containing `[...]` or `{"dishes": [...]}`, or `-` for stdin
        json_file: String,
    },
}

#[derive(Subcommand, Debug)]
enum DutiesCommand {
    /// Toggle a personal kitchen duty (prep, cook, clean) for a date and slot
    Toggle {
        /// Date (YYYY-MM-DD)
        #[arg(long, value_name = "YYYY-MM-DD")]
        date: String,
        /// Meal slot
        #[arg(long, value_enum)]
        slot: MealTypeArg,
        /// Duty kind
        #[arg(long, value_enum)]
        kind: DutyKindArg,
    },
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, ValueEnum)]
enum MealScope {
    Home,
    All,
}

impl MealScope {
    fn as_str(self) -> &'static str {
        match self {
            MealScope::Home => "home",
            MealScope::All => "all",
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, ValueEnum)]
enum MealKindFilter {
    All,
    Home,
    Out,
}

impl MealKindFilter {
    fn as_str(self) -> &'static str {
        match self {
            MealKindFilter::All => "all",
            MealKindFilter::Home => "home",
            MealKindFilter::Out => "out",
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, ValueEnum)]
enum MealTypeArg {
    Breakfast,
    Lunch,
    Dinner,
    Snack,
    Late,
}

impl MealTypeArg {
    fn as_str(self) -> &'static str {
        match self {
            MealTypeArg::Breakfast => "breakfast",
            MealTypeArg::Lunch => "lunch",
            MealTypeArg::Dinner => "dinner",
            MealTypeArg::Snack => "snack",
            MealTypeArg::Late => "late",
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, ValueEnum)]
enum PhotoSourceArg {
    Meal,
    Review,
}

impl PhotoSourceArg {
    fn as_str(self) -> &'static str {
        match self {
            PhotoSourceArg::Meal => "meal",
            PhotoSourceArg::Review => "review",
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, ValueEnum)]
enum OutingCategoryArg {
    Meal,
    Drink,
    Dessert,
    Snack,
}

impl OutingCategoryArg {
    fn as_str(self) -> &'static str {
        match self {
            OutingCategoryArg::Meal => "meal",
            OutingCategoryArg::Drink => "drink",
            OutingCategoryArg::Dessert => "dessert",
            OutingCategoryArg::Snack => "snack",
        }
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, ValueEnum)]
enum DutyKindArg {
    Prep,
    Cook,
    Clean,
}

impl DutyKindArg {
    fn as_str(self) -> &'static str {
        match self {
            DutyKindArg::Prep => "prep",
            DutyKindArg::Cook => "cook",
            DutyKindArg::Clean => "clean",
        }
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    let cli = Cli::parse();
    let as_json = cli.json;
    match run(cli).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("{}", err.render(as_json));
            ExitCode::from(err.exit_code() as u8)
        }
    }
}

fn print_json(val: &Value) -> Result<(), CliError> {
    let out = serde_json::to_string_pretty(val)
        .map_err(|e| CliError::Io(format!("Failed to serialize output JSON: {e}")))?;
    println!("{out}");
    Ok(())
}

fn build_client(cli: &Cli) -> Result<ApiClient, CliError> {
    let cfg_path = default_config_path()?;
    let stored = load_stored_config(&cfg_path)?;
    let resolved = resolve_config(cli.url.as_deref(), cli.token.as_deref(), &stored)?;
    ApiClient::new(resolved.url, resolved.token, cli.idempotency_key.clone())
}

async fn run(cli: Cli) -> Result<(), CliError> {
    match &cli.command {
        Command::Auth { action } => match action {
            AuthCommand::Login => {
                let raw_url = cli
                    .url
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        CliError::Config(
                            "Missing --url (or GANCOOK_URL). Usage: gancook auth login --url <URL> --token <TOKEN>"
                                .to_string(),
                        )
                    })?;
                let raw_token = cli
                    .token
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        CliError::Config(
                            "Missing --token (or GANCOOK_TOKEN). Usage: gancook auth login --url <URL> --token <TOKEN>"
                                .to_string(),
                        )
                    })?;

                let url = normalize_url(raw_url)?;
                let client = ApiClient::new(url.clone(), raw_token.to_string(), None)?;
                let ctx = client.get_json("/api/v1/agent/context", &[]).await?;

                let cfg_path = default_config_path()?;
                save_stored_config(
                    &cfg_path,
                    &StoredConfig {
                        url: Some(url.clone()),
                        token: Some(raw_token.to_string()),
                    },
                )?;

                if cli.json {
                    print_json(&json!({
                        "ok": true,
                        "url": url,
                        "tokenPrefix": mask_token(raw_token),
                        "configPath": cfg_path.display().to_string(),
                        "familyName": ctx.get("familyName").cloned().unwrap_or(Value::Null),
                        "user": ctx.get("user").cloned().unwrap_or(Value::Null),
                    }))?;
                } else {
                    println!(
                        "{}",
                        format::format_login(
                            &ctx,
                            &url,
                            &mask_token(raw_token),
                            &cfg_path.display().to_string(),
                        )
                    );
                }
                Ok(())
            }
            AuthCommand::Whoami => {
                let client = build_client(&cli)?;
                let ctx = client.get_json("/api/v1/agent/context", &[]).await?;
                let masked = mask_token(client.token());

                if cli.json {
                    print_json(&json!({
                        "url": client.base_url(),
                        "tokenPrefix": masked,
                        "version": ctx.get("version").cloned().unwrap_or(Value::Null),
                        "familyName": ctx.get("familyName").cloned().unwrap_or(Value::Null),
                        "timezone": ctx.get("timezone").cloned().unwrap_or(Value::Null),
                        "today": ctx.get("today").cloned().unwrap_or(Value::Null),
                        "user": ctx.get("user").cloned().unwrap_or(Value::Null),
                    }))?;
                } else {
                    println!("{}", format::format_whoami(&ctx, client.base_url(), &masked));
                }
                Ok(())
            }
        },

        Command::Context => {
            let client = build_client(&cli)?;
            let ctx = client.get_json("/api/v1/agent/context", &[]).await?;
            if cli.json {
                print_json(&ctx)?;
            } else {
                println!("{}", format::format_context(&ctx));
            }
            Ok(())
        }

        Command::Meals { action } => {
            let client = build_client(&cli)?;
            match action {
                MealsCommand::List(args) => {
                    let mut query: Vec<(&str, String)> = Vec::new();
                    if let Some(scope) = args.scope {
                        query.push(("scope", scope.as_str().to_string()));
                    }
                    if let Some(kind) = args.kind {
                        query.push(("kind", kind.as_str().to_string()));
                    }
                    if let Some(ref q) = args.q {
                        let clean = q.trim();
                        if !clean.is_empty() {
                            query.push(("q", clean.to_string()));
                        }
                    }
                    if let Some(ref date) = args.date {
                        query.push(("date", validate_date(date)?));
                    }
                    let resp = client.get_json("/api/v1/meals", &query).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("{}", format::format_meals_list(&resp));
                    }
                    Ok(())
                }
                MealsCommand::Show { id } => {
                    let path = format!("/api/v1/meals/{}", encode_path_segment(id));
                    let resp = client.get_json(&path, &[]).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("{}", format::format_meal_detail(&resp));
                    }
                    Ok(())
                }
                MealsCommand::Create(args) => {
                    let date = validate_date(&args.date)?;
                    let dining_time = validate_hhmm(&args.dining_time, "dining-time")?;
                    let deadline = validate_hhmm(&args.deadline, "deadline")?;
                    let mut body = Map::new();
                    body.insert("mealType".to_string(), json!(args.meal_type.as_str()));
                    body.insert("date".to_string(), json!(date));
                    body.insert("diningTime".to_string(), json!(dining_time));
                    body.insert("deadline".to_string(), json!(deadline));
                    if let Some(ref title) = args.title {
                        let clean = title.trim();
                        if !clean.is_empty() {
                            body.insert("title".to_string(), json!(clean));
                        }
                    }
                    let resp = client.post_json("/api/v1/meals", &Value::Object(body)).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("{}", format::format_meal_created(&resp));
                    }
                    Ok(())
                }
                MealsCommand::Order { meal_id, dish_id } => {
                    let path = format!(
                        "/api/v1/meals/{}/orders/toggle",
                        encode_path_segment(meal_id)
                    );
                    let resp = client
                        .post_json(&path, &json!({ "dishId": dish_id }))
                        .await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("{}", format::format_order_toggled(&resp, meal_id));
                    }
                    Ok(())
                }
                MealsCommand::UploadPhoto(args) => {
                    let part = file_to_multipart_part(&args.file_path).await?;
                    let form = Form::new()
                        .text("source", args.source.as_str().to_string())
                        .part("file", part);
                    let path = format!(
                        "/api/v1/meals/{}/photos",
                        encode_path_segment(&args.meal_id)
                    );
                    let resp = client.post_multipart(&path, form).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("{}", format::format_photo_uploaded(&resp, &args.meal_id));
                    }
                    Ok(())
                }
                MealsCommand::Outing(args) => {
                    let mut body = Map::new();
                    if let Some(ref venue) = args.venue {
                        body.insert("venueName".to_string(), json!(venue.trim()));
                    }
                    if let Some(category) = args.category {
                        body.insert("category".to_string(), json!(category.as_str()));
                    }
                    if let Some(ref total) = args.total {
                        body.insert("total".to_string(), json!(total.trim()));
                    }
                    if let Some(headcount) = args.headcount {
                        body.insert("headcount".to_string(), json!(headcount));
                    }
                    if let Some(ref paid) = args.paid {
                        body.insert("paid".to_string(), json!(paid.trim()));
                    }
                    if !args.companions.is_empty() {
                        body.insert("companions".to_string(), json!(args.companions));
                    }

                    let path = format!(
                        "/api/v1/meals/{}/outing",
                        encode_path_segment(&args.meal_id)
                    );
                    let resp = client.put_json(&path, &Value::Object(body)).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("Saved outing details for meal {}", args.meal_id);
                    }
                    Ok(())
                }
                MealsCommand::Review(args) => {
                    let mut body = Map::new();
                    body.insert("scoreX10".to_string(), json!(args.score_x10));
                    let mode = if let Some(ref dims_spec) = args.dims_json {
                        let dims = parse_dims_spec(dims_spec)?;
                        body.insert("dims".to_string(), Value::Object(dims));
                        "sci"
                    } else {
                        "simple"
                    };
                    body.insert("mode".to_string(), json!(mode));
                    if let Some(ref comment) = args.comment {
                        let clean = comment.trim();
                        if !clean.is_empty() {
                            body.insert("comment".to_string(), json!(clean));
                        }
                    }

                    let path = format!(
                        "/api/v1/meals/{}/review",
                        encode_path_segment(&args.meal_id)
                    );
                    let resp = client.put_json(&path, &Value::Object(body)).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!(
                            "Submitted {mode} review (★{}) for meal {}",
                            format::format_score_x10(i64::from(args.score_x10)),
                            args.meal_id
                        );
                    }
                    Ok(())
                }
            }
        }

        Command::Prep { action } => {
            let client = build_client(&cli)?;
            match action {
                PrepCommand::List { date } => {
                    let mut query = Vec::new();
                    if let Some(ref d) = date {
                        query.push(("date", validate_date(d)?));
                    }
                    let resp = client.get_json("/api/v1/prep", &query).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("{}", format::format_prep_list(&resp));
                    }
                    Ok(())
                }
                PrepCommand::Create(args) => {
                    let date = validate_date(&args.date)?;
                    let items = parse_prep_items_spec(&args.items_json)?;
                    let items_str = serde_json::to_string(&items)
                        .map_err(|e| CliError::Input(format!("Failed to encode items JSON: {e}")))?;

                    let mut form = Form::new()
                        .text("date", date.clone())
                        .text("slot", args.slot.as_str().to_string())
                        .text("items", items_str);
                    if let Some(ref note) = args.note {
                        let clean = note.trim();
                        if !clean.is_empty() {
                            form = form.text("note", clean.to_string());
                        }
                    }
                    if let Some(ref image_path) = args.image {
                        let part = file_to_multipart_part(image_path).await?;
                        form = form.part("image", part);
                    }

                    let resp = client.post_multipart("/api/v1/prep", form).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        let id = resp.get("id").and_then(Value::as_str).unwrap_or("-");
                        println!(
                            "Created prep log {id} ({date} {}, {} item(s))",
                            args.slot.as_str(),
                            items.len()
                        );
                    }
                    Ok(())
                }
                PrepCommand::Delete { id } => {
                    let path = format!("/api/v1/prep/{}", encode_path_segment(id));
                    let resp = client.delete_json(&path).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("Deleted prep log {id}");
                    }
                    Ok(())
                }
            }
        }

        Command::Dishes { action } => {
            let client = build_client(&cli)?;
            match action {
                DishesCommand::List { include_archived } => {
                    let mut query = Vec::new();
                    if *include_archived {
                        query.push(("includeArchived", "1".to_string()));
                    }
                    let resp = client.get_json("/api/v1/menu", &query).await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("{}", format::format_dishes_list(&resp));
                    }
                    Ok(())
                }
                DishesCommand::BatchImport { json_file } => {
                    let dishes = load_batch_dishes(json_file)?;
                    let resp = client
                        .post_json("/api/v1/dishes/batch", &json!({ "dishes": dishes }))
                        .await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!("{}", format::format_batch_import(&resp));
                    }
                    Ok(())
                }
            }
        }

        Command::Duties { action } => {
            let client = build_client(&cli)?;
            match action {
                DutiesCommand::Toggle { date, slot, kind } => {
                    let valid_date = validate_date(date)?;
                    let resp = client
                        .post_json(
                            "/api/v1/duties/toggle",
                            &json!({
                                "date": valid_date,
                                "slot": slot.as_str(),
                                "kind": kind.as_str(),
                            }),
                        )
                        .await?;
                    if cli.json {
                        print_json(&resp)?;
                    } else {
                        println!(
                            "{}",
                            format::format_duty_toggled(
                                &resp,
                                &valid_date,
                                slot.as_str(),
                                kind.as_str(),
                            )
                        );
                    }
                    Ok(())
                }
            }
        }

        Command::Stats => {
            let client = build_client(&cli)?;
            let resp = client.get_json("/api/v1/stats", &[]).await?;
            if cli.json {
                print_json(&resp)?;
            } else {
                println!("{}", format::format_stats(&resp));
            }
            Ok(())
        }

        Command::McpBridge => {
            let client = build_client(&cli)?;
            mcp_bridge::run_mcp_bridge(&client).await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_auth_login_with_global_flags_after_subcommand() {
        let cli = Cli::try_parse_from([
            "gancook",
            "auth",
            "login",
            "--url",
            "https://gancook.10k.ren",
            "--token",
            "gc_test_123",
            "--json",
        ])
        .unwrap();
        assert_eq!(cli.url.as_deref(), Some("https://gancook.10k.ren"));
        assert_eq!(cli.token.as_deref(), Some("gc_test_123"));
        assert!(cli.json);
        assert!(matches!(
            cli.command,
            Command::Auth {
                action: AuthCommand::Login
            }
        ));
    }

    #[test]
    fn parses_meals_create_and_review_and_prep_and_duties() {
        let create = Cli::try_parse_from([
            "gancook",
            "--idempotency-key",
            "k1",
            "meals",
            "create",
            "--meal-type",
            "dinner",
            "--date",
            "2026-12-28",
            "--dining-time",
            "18:30",
            "--deadline",
            "17:30",
            "--title",
            "家常晚餐",
        ])
        .unwrap();
        assert_eq!(create.idempotency_key.as_deref(), Some("k1"));

        let review = Cli::try_parse_from([
            "gancook",
            "meals",
            "review",
            "meal-1",
            "--score-x10",
            "48",
            "--comment",
            "好吃",
            "--dims-json",
            r#"{"taste":50}"#,
        ])
        .unwrap();
        assert!(matches!(
            review.command,
            Command::Meals {
                action: MealsCommand::Review(_)
            }
        ));

        // Out-of-range score rejected by clap
        assert!(Cli::try_parse_from([
            "gancook",
            "meals",
            "review",
            "meal-1",
            "--score-x10",
            "55",
        ])
        .is_err());

        let prep = Cli::try_parse_from([
            "gancook",
            "prep",
            "create",
            "--date",
            "2026-12-28",
            "--slot",
            "dinner",
            "--items-json",
            "@items.json",
            "--note",
            "买菜",
            "--image",
            "receipt.jpg",
        ])
        .unwrap();
        assert!(matches!(
            prep.command,
            Command::Prep {
                action: PrepCommand::Create(_)
            }
        ));

        let duty = Cli::try_parse_from([
            "gancook",
            "duties",
            "toggle",
            "--date",
            "2026-12-28",
            "--slot",
            "dinner",
            "--kind",
            "cook",
        ])
        .unwrap();
        assert!(matches!(
            duty.command,
            Command::Duties {
                action: DutiesCommand::Toggle { .. }
            }
        ));

        let bridge = Cli::try_parse_from(["gancook", "mcp-bridge"]).unwrap();
        assert!(matches!(bridge.command, Command::McpBridge));
    }

    #[test]
    fn parses_all_remaining_subcommands() {
        assert!(Cli::try_parse_from(["gancook", "auth", "whoami", "--json"]).is_ok());
        assert!(Cli::try_parse_from(["gancook", "context"]).is_ok());
        assert!(Cli::try_parse_from([
            "gancook",
            "meals",
            "list",
            "--scope",
            "all",
            "--kind",
            "out",
            "--q",
            "火锅",
            "--date",
            "2026-12-28",
        ])
        .is_ok());
        assert!(Cli::try_parse_from(["gancook", "meals", "show", "m-1"]).is_ok());
        assert!(Cli::try_parse_from(["gancook", "meals", "order", "m-1", "d-1"]).is_ok());
        assert!(Cli::try_parse_from([
            "gancook",
            "meals",
            "upload-photo",
            "m-1",
            "photo.jpg",
            "--source",
            "review",
        ])
        .is_ok());
        assert!(Cli::try_parse_from([
            "gancook",
            "meals",
            "outing",
            "m-1",
            "--venue",
            "老街砂锅粥",
            "--category",
            "meal",
            "--total",
            "168.50",
            "--headcount",
            "3",
            "--paid",
            "158.00",
        ])
        .is_ok());
        assert!(Cli::try_parse_from(["gancook", "prep", "list", "--date", "2026-12-28"]).is_ok());
        assert!(Cli::try_parse_from(["gancook", "prep", "delete", "p-1"]).is_ok());
        assert!(
            Cli::try_parse_from(["gancook", "dishes", "list", "--include-archived"]).is_ok()
        );
        assert!(
            Cli::try_parse_from(["gancook", "dishes", "batch-import", "recipes.json"]).is_ok()
        );
        assert!(Cli::try_parse_from(["gancook", "stats", "--json"]).is_ok());
    }
}
