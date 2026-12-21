/**
 * Supabase database typing. Mirrors supabase/migrations/*.sql.
 * Keep in sync when editing migrations.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface Database {
  public: {
    Tables: {
      users: {
        Row: {
          id: string;
          email: string | null;
          display_name: string | null;
          default_country: string | null;
          default_language: string | null;
          timezone: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email?: string | null;
          display_name?: string | null;
          default_country?: string | null;
          default_language?: string | null;
          timezone?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          email?: string | null;
          display_name?: string | null;
          default_country?: string | null;
          default_language?: string | null;
          timezone?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      projects: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          url: string;
          sitemap_url: string | null;
          default_country: string | null;
          default_language: string | null;
          industry: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          url: string;
          sitemap_url?: string | null;
          default_country?: string | null;
          default_language?: string | null;
          industry?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          name?: string;
          url?: string;
          sitemap_url?: string | null;
          default_country?: string | null;
          default_language?: string | null;
          industry?: string | null;
          notes?: string | null;
          updated_at?: string;
        };
        Relationships: [{ foreignKeyName: 'projects_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      integrations: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          provider: string;
          status: string;
          config: Json;
          last_synced_at: string | null;
          last_error: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          provider: string;
          status?: string;
          config?: Json;
          last_synced_at?: string | null;
          last_error?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          status?: string;
          config?: Json;
          last_synced_at?: string | null;
          last_error?: string | null;
          updated_at?: string;
        };
        Relationships: [{ foreignKeyName: 'integrations_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      audits: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          type: string;
          target: string;
          status: string;
          options: Json;
          overall_score: number | null;
          category_scores: Json;
          pages_total: number | null;
          pages_audited: number | null;
          summary: Json;
          error: string | null;
          started_at: string | null;
          completed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          type: string;
          target: string;
          status?: string;
          options?: Json;
          overall_score?: number | null;
          category_scores?: Json;
          pages_total?: number | null;
          pages_audited?: number | null;
          summary?: Json;
          error?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          status?: string;
          overall_score?: number | null;
          category_scores?: Json;
          pages_total?: number | null;
          pages_audited?: number | null;
          summary?: Json;
          error?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          updated_at?: string;
        };
        Relationships: [{ foreignKeyName: 'audits_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      audit_pages: {
        Row: {
          id: string;
          audit_id: string;
          url: string;
          final_url: string | null;
          status_code: number | null;
          redirect_chain: Json;
          robots_allowed: boolean | null;
          indexable: boolean | null;
          title: string | null;
          meta_description: string | null;
          h1: string | null;
          canonical: string | null;
          word_count: number | null;
          scores: Json;
          psi: Json;
          data: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          audit_id: string;
          url: string;
          final_url?: string | null;
          status_code?: number | null;
          redirect_chain?: Json;
          robots_allowed?: boolean | null;
          indexable?: boolean | null;
          title?: string | null;
          meta_description?: string | null;
          h1?: string | null;
          canonical?: string | null;
          word_count?: number | null;
          scores?: Json;
          psi?: Json;
          data?: Json;
          created_at?: string;
        };
        Update: {
          url?: string;
          final_url?: string | null;
          status_code?: number | null;
          redirect_chain?: Json;
          robots_allowed?: boolean | null;
          indexable?: boolean | null;
          title?: string | null;
          meta_description?: string | null;
          h1?: string | null;
          canonical?: string | null;
          word_count?: number | null;
          scores?: Json;
          psi?: Json;
          data?: Json;
        };
        Relationships: [{ foreignKeyName: 'audit_pages_audit_id_fkey'; columns: ['audit_id']; referencedRelation: 'audits'; referencedColumns: ['id'] }];
      };
      seo_issues: {
        Row: {
          id: string;
          audit_id: string;
          page_id: string | null;
          category: string;
          code: string;
          severity: string;
          priority: string;
          title: string;
          description: string;
          evidence: string | null;
          recommendation: string | null;
          example: string | null;
          data_source: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          audit_id: string;
          page_id?: string | null;
          category: string;
          code: string;
          severity: string;
          priority: string;
          title: string;
          description: string;
          evidence?: string | null;
          recommendation?: string | null;
          example?: string | null;
          data_source?: string;
          created_at?: string;
        };
        Update: {
          category?: string;
          code?: string;
          severity?: string;
          priority?: string;
          title?: string;
          description?: string;
          evidence?: string | null;
          recommendation?: string | null;
          example?: string | null;
          data_source?: string;
        };
        Relationships: [{ foreignKeyName: 'seo_issues_audit_id_fkey'; columns: ['audit_id']; referencedRelation: 'audits'; referencedColumns: ['id'] }];
      };
      articles: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          title: string | null;
          original_content: string;
          current_content: string | null;
          content_format: string;
          source_type: string;
          source_url: string | null;
          focus_keyword: string | null;
          topic: string | null;
          country: string | null;
          language: string | null;
          category: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          title?: string | null;
          original_content: string;
          current_content?: string | null;
          content_format?: string;
          source_type?: string;
          source_url?: string | null;
          focus_keyword?: string | null;
          topic?: string | null;
          country?: string | null;
          language?: string | null;
          category?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          title?: string | null;
          current_content?: string | null;
          focus_keyword?: string | null;
          topic?: string | null;
          country?: string | null;
          language?: string | null;
          category?: string | null;
          updated_at?: string;
        };
        Relationships: [{ foreignKeyName: 'articles_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      article_analyses: {
        Row: {
          id: string;
          article_id: string;
          user_id: string;
          mode: string;
          seo_score: number | null;
          category_scores: Json;
          issues: Json;
          keywords: Json;
          metadata: Json;
          optimized_content: string | null;
          suggestions: Json;
          ai_used: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          article_id: string;
          user_id: string;
          mode: string;
          seo_score?: number | null;
          category_scores?: Json;
          issues?: Json;
          keywords?: Json;
          metadata?: Json;
          optimized_content?: string | null;
          suggestions?: Json;
          ai_used?: boolean;
          created_at?: string;
        };
        Update: {
          seo_score?: number | null;
          category_scores?: Json;
          issues?: Json;
          keywords?: Json;
          metadata?: Json;
          optimized_content?: string | null;
          suggestions?: Json;
          ai_used?: boolean;
        };
        Relationships: [{ foreignKeyName: 'article_analyses_article_id_fkey'; columns: ['article_id']; referencedRelation: 'articles'; referencedColumns: ['id'] }];
      };
      keyword_research: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          seed: string;
          country: string | null;
          language: string | null;
          intent: string | null;
          industry: string | null;
          provider: string | null;
          status: string;
          keywords_found: number | null;
          summary: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          seed: string;
          country?: string | null;
          language?: string | null;
          intent?: string | null;
          industry?: string | null;
          provider?: string | null;
          status?: string;
          keywords_found?: number | null;
          summary?: Json;
          created_at?: string;
        };
        Update: {
          status?: string;
          provider?: string | null;
          keywords_found?: number | null;
          summary?: Json;
        };
        Relationships: [{ foreignKeyName: 'keyword_research_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      keywords: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          keyword: string;
          country: string | null;
          language: string | null;
          intent: string | null;
          category: string | null;
          search_volume: number | null;
          cpc: number | null;
          currency: string | null;
          competition: number | null;
          difficulty: number | null;
          provider: string | null;
          retrieved_at: string | null;
          data_source: string;
          opportunity_score: number | null;
          saved: boolean;
          keyword_group_id: string | null;
          cluster_topic: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          keyword: string;
          country?: string | null;
          language?: string | null;
          intent?: string | null;
          category?: string | null;
          search_volume?: number | null;
          cpc?: number | null;
          currency?: string | null;
          competition?: number | null;
          difficulty?: number | null;
          provider?: string | null;
          retrieved_at?: string | null;
          data_source?: string;
          opportunity_score?: number | null;
          saved?: boolean;
          keyword_group_id?: string | null;
          cluster_topic?: string | null;
          created_at?: string;
        };
        Update: {
          project_id?: string | null;
          intent?: string | null;
          category?: string | null;
          search_volume?: number | null;
          cpc?: number | null;
          currency?: string | null;
          competition?: number | null;
          difficulty?: number | null;
          provider?: string | null;
          retrieved_at?: string | null;
          opportunity_score?: number | null;
          saved?: boolean;
          keyword_group_id?: string | null;
          cluster_topic?: string | null;
        };
        Relationships: [{ foreignKeyName: 'keywords_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      keyword_groups: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          description: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          description?: string | null;
          created_at?: string;
        };
        Update: {
          name?: string;
          description?: string | null;
        };
        Relationships: [{ foreignKeyName: 'keyword_groups_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      opportunities: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          audit_id: string | null;
          type: string;
          url: string;
          queries: Json;
          evidence: Json;
          recommended_action: string | null;
          explanation: string | null;
          opportunity_score: number | null;
          priority: string | null;
          difficulty: string | null;
          confidence: number | null;
          potential_benefit: string | null;
          data_source: string;
          status: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          audit_id?: string | null;
          type: string;
          url: string;
          queries?: Json;
          evidence?: Json;
          recommended_action?: string | null;
          explanation?: string | null;
          opportunity_score?: number | null;
          priority?: string | null;
          difficulty?: string | null;
          confidence?: number | null;
          potential_benefit?: string | null;
          data_source?: string;
          status?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          status?: string;
          explanation?: string | null;
          opportunity_score?: number | null;
          updated_at?: string;
        };
        Relationships: [{ foreignKeyName: 'opportunities_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      search_console_metrics: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          site_url: string;
          query: string | null;
          page: string;
          date: string;
          clicks: number;
          impressions: number;
          ctr: number | null;
          position: number | null;
          device: string | null;
          country: string | null;
          search_appearance: string | null;
          synced_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          site_url: string;
          query?: string | null;
          page: string;
          date: string;
          clicks: number;
          impressions: number;
          ctr?: number | null;
          position?: number | null;
          device?: string | null;
          country?: string | null;
          search_appearance?: string | null;
          synced_at?: string;
        };
        Update: {
          clicks?: number;
          impressions?: number;
          ctr?: number | null;
          position?: number | null;
          synced_at?: string;
        };
        Relationships: [{ foreignKeyName: 'search_console_metrics_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      monetization_metrics: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          keyword_id: string | null;
          metric_type: string;
          value: number | null;
          currency: string | null;
          country: string | null;
          device: string | null;
          ad_unit: string | null;
          source: string | null;
          period_start: string | null;
          period_end: string | null;
          retrieved_at: string | null;
          is_actual: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          keyword_id?: string | null;
          metric_type: string;
          value?: number | null;
          currency?: string | null;
          country?: string | null;
          device?: string | null;
          ad_unit?: string | null;
          source?: string | null;
          period_start?: string | null;
          period_end?: string | null;
          retrieved_at?: string | null;
          is_actual?: boolean;
          created_at?: string;
        };
        Update: {
          value?: number | null;
          currency?: string | null;
          retrieved_at?: string | null;
        };
        Relationships: [{ foreignKeyName: 'monetization_metrics_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      content_clusters: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          name: string;
          pillar_topic: string | null;
          description: string | null;
          keywords: Json;
          generated_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          name: string;
          pillar_topic?: string | null;
          description?: string | null;
          keywords?: Json;
          generated_by?: string;
          created_at?: string;
        };
        Update: {
          name?: string;
          pillar_topic?: string | null;
          description?: string | null;
          keywords?: Json;
        };
        Relationships: [{ foreignKeyName: 'content_clusters_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      content_calendar: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          cluster_id: string | null;
          title: string;
          target_keyword: string | null;
          supporting_keywords: Json;
          status: string;
          assigned_url: string | null;
          due_date: string | null;
          priority: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          cluster_id?: string | null;
          title: string;
          target_keyword?: string | null;
          supporting_keywords?: Json;
          status?: string;
          assigned_url?: string | null;
          due_date?: string | null;
          priority?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          title?: string;
          target_keyword?: string | null;
          supporting_keywords?: Json;
          status?: string;
          assigned_url?: string | null;
          due_date?: string | null;
          priority?: string | null;
          notes?: string | null;
          updated_at?: string;
        };
        Relationships: [{ foreignKeyName: 'content_calendar_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      reports: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          type: string;
          title: string;
          source_type: string | null;
          source_id: string | null;
          payload: Json;
          data_sources: Json;
          unavailable: Json;
          period_start: string | null;
          period_end: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          type: string;
          title: string;
          source_type?: string | null;
          source_id?: string | null;
          payload?: Json;
          data_sources?: Json;
          unavailable?: Json;
          period_start?: string | null;
          period_end?: string | null;
          created_at?: string;
        };
        Update: {
          title?: string;
          payload?: Json;
        };
        Relationships: [{ foreignKeyName: 'reports_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      background_jobs: {
        Row: {
          id: string;
          user_id: string;
          project_id: string | null;
          type: string;
          status: string;
          payload: Json;
          attempts: number;
          max_attempts: number;
          progress: number;
          progress_total: number | null;
          result: Json;
          error: string | null;
          scheduled_at: string;
          started_at: string | null;
          completed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          project_id?: string | null;
          type: string;
          payload?: Json;
          status?: string;
          attempts?: number;
          max_attempts?: number;
          progress?: number;
          progress_total?: number | null;
          result?: Json;
          error?: string | null;
          scheduled_at?: string;
          started_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          status?: string;
          attempts?: number;
          progress?: number;
          progress_total?: number | null;
          result?: Json;
          error?: string | null;
          scheduled_at?: string;
          started_at?: string | null;
          completed_at?: string | null;
          updated_at?: string;
        };
        Relationships: [{ foreignKeyName: 'background_jobs_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
      audit_logs: {
        Row: {
          id: string;
          user_id: string | null;
          action: string;
          resource_type: string | null;
          resource_id: string | null;
          ip: string | null;
          user_agent: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          action: string;
          resource_type?: string | null;
          resource_id?: string | null;
          ip?: string | null;
          user_agent?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Update: {};
        Relationships: [];
      };
      ai_cache: {
        Row: {
          id: string;
          user_id: string;
          agent: string;
          prompt_version: string;
          input_hash: string;
          response: Json;
          created_at: string;
          expires_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          agent: string;
          prompt_version: string;
          input_hash: string;
          response: Json;
          created_at?: string;
          expires_at: string;
        };
        Update: {};
        Relationships: [{ foreignKeyName: 'ai_cache_user_id_fkey'; columns: ['user_id']; referencedRelation: 'users'; referencedColumns: ['id'] }];
      };
    };
    Views: Record<string, never>;
    Functions: {
      claim_background_jobs: {
        Args: { p_limit?: number };
        Returns: Database['public']['Tables']['background_jobs']['Row'][];
      };
      recover_stale_background_jobs: {
        Args: { p_cutoff: string };
        Returns: number;
      };
    };
    Enums: Record<string, never>;
  };
}

export type Tables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row'];
